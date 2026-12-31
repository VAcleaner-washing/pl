import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.0";
import { DEFAULT_CATALOG, DEFAULT_SLOTS, rentalExtensionQuote } from "./config.ts";
import { settlementFromBooking } from "./settlement.mjs";

const corsHeaders={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...corsHeaders,"Content-Type":"application/json; charset=utf-8"}});
const validBookingId=(value:unknown)=>/^[0-9a-f-]{36}$/i.test(String(value??""));
const dateValue=(value:unknown)=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+"T12:00:00Z"))&&new Date(value+"T12:00:00Z").toISOString().slice(0,10)===value?value:"";
const validTime=(value:unknown)=>typeof value==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const defaultCatalog:any=structuredClone(DEFAULT_CATALOG);
const defaultSlots:any=structuredClone(DEFAULT_SLOTS);
function mergeCatalog(value:any){const out:any=structuredClone(defaultCatalog);if(!value||typeof value!=="object")return out;const pp=Number(value.puzziPacketPrice);if(Number.isFinite(pp)&&pp>=0)out.puzziPacketPrice=pp;for(const [code,item] of Object.entries(value.products||{})){if(item&&typeof item==="object")out.products[code]={...(out.products[code]||{}),...(item as Record<string,any>)}}for(const [code,item] of Object.entries(value.extras||{})){if(item&&typeof item==="object")out.extras[code]={...(out.extras[code]||{}),...(item as Record<string,any>)}}return out}
function normalizeSlots(value:any){const out={morningStart:String(value?.morningStart??defaultSlots.morningStart),morningEnd:String(value?.morningEnd??defaultSlots.morningEnd),eveningStart:String(value?.eveningStart??defaultSlots.eveningStart),eveningEnd:String(value?.eveningEnd??defaultSlots.eveningEnd)};return Object.values(out).every(validTime)?out:structuredClone(defaultSlots)}
function inWindow(time:string,window:string,slots:any){return window==="morning"?time>=slots.morningStart&&time<=slots.morningEnd:time>=slots.eveningStart&&time<=slots.eveningEnd}
Deno.serve(async(request:Request)=>{if(request.method==="OPTIONS")return new Response("ok",{headers:corsHeaders});if(request.method!=="POST")return json({error:"method_not_allowed"},405);try{
 const supabaseUrl=Deno.env.get("SUPABASE_URL"),serviceRoleKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),token=(request.headers.get("Authorization")??"").replace(/^Bearer\s+/i,"");if(!supabaseUrl||!serviceRoleKey||!token)return json({error:"unauthorized"},401);
 const supabase=createClient(supabaseUrl,serviceRoleKey,{auth:{persistSession:false,autoRefreshToken:false}});const {data:userData,error:userError}=await supabase.auth.getUser(token);if(userError||!userData.user)return json({error:"unauthorized"},401);const {data:admin}=await supabase.from("admin_users").select("user_id").eq("user_id",userData.user.id).maybeSingle();if(!admin)return json({error:"forbidden"},403);
 const body=await request.json() as Record<string,any>,bookingId=String(body.bookingId||"");if(!validBookingId(bookingId))return json({error:"invalid_booking"},400);
 const [{data:current,error:currentError},{data:settings,error:settingsError}]=await Promise.all([supabase.from("vacleaner_bookings").select("*").eq("id",bookingId).single(),supabase.from("vacleaner_settings").select("key,value").in("key",["catalog","booking_slots"])]);if(currentError||!current)return json({error:"invalid_booking"},404);if(settingsError)throw settingsError;if(String(current.status||"")!=="issued")return json({error:"extension_only_for_issued"},409);
 const settingsMap=Object.fromEntries((settings||[]).map((row:any)=>[row.key,row.value])),catalog=mergeCatalog(settingsMap.catalog),slots=normalizeSlots(settingsMap.booking_slots),product=catalog.products?.[String(current.product_code||"")];if(!product)return json({error:"invalid_product"},400);
 const extras=current.extras&&typeof current.extras==="object"?current.extras:{};
 const oldEnd=new Date(String(current.end_at||""));
 const returnDate=dateValue(body.returnDate),returnWindow=body.returnWindow==="morning"?"morning":body.returnWindow==="evening"?"evening":"";
 const returnTime=String(body.returnTime||(returnWindow==="morning"?slots.morningEnd:slots.eveningEnd));
 if(!returnDate||!returnWindow||!validTime(returnTime)||!inWindow(returnTime,returnWindow,slots)||!Number.isFinite(oldEnd.getTime()))return json({error:"invalid_exact_time"},400);
 const newEnd=`${returnDate}T${returnTime}:00.000Z`,oldReturnTime=oldEnd.toISOString().slice(11,16);
 if(Date.parse(newEnd)<=oldEnd.getTime())return json({error:"invalid_extension"},409);
 // The old Pages bundle previews by re-pricing the full rental. Reject its
 // incomplete submission rather than silently charge a different amount.
 if(typeof body.expectedUpdatedAt!=="string"||!body.expectedUpdatedAt||
    ![body.expectedAddedRentalAmount,body.expectedNewBaseAmount,body.expectedTotalAmount].every(value=>Number.isSafeInteger(value)&&value>=0))return json({error:"extension_quote_refresh_required"},409);
 if(body.expectedUpdatedAt!==String(current.updated_at))return json({error:"extension_conflict"},409);
 const quote=rentalExtensionQuote(current,product,returnDate,returnWindow);
 if(!quote||extras.settlement?.completed===true||(extras.rental_extensions!=null&&!Array.isArray(extras.rental_extensions)))return json({error:"extension_price_conflict"},409);
 if(body.expectedAddedRentalAmount!==quote.added||body.expectedNewBaseAmount!==quote.newBase||body.expectedTotalAmount!==quote.newTotal)return json({error:"extension_price_changed"},409);
 const now=new Date().toISOString(),history=Array.isArray(extras.rental_extensions)?extras.rental_extensions:[],
   extension={extended_at:now,old_return_date:String(current.return_date),old_return_window:String(current.return_window||"evening"),old_return_time:oldReturnTime,
     new_return_date:returnDate,new_return_window:returnWindow,new_return_time:returnTime,old_base_amount:quote.oldBase,new_base_amount:quote.newBase,
     old_total_amount:quote.oldTotal,new_total_amount:quote.newTotal,added_rental_amount:quote.added,added_gross_amount:quote.addedGross,
     added_discount_amount:quote.addedDiscount,added_discount_percent:quote.percent,added_paid_days:quote.addedDays,
     old_base_before_discount:quote.oldGross,new_base_before_discount:quote.newGross,
     deposit_amount_preserved:current.deposit_amount,deposit_paid_preserved:current.deposit_paid===true};
 const nextExtras:any={...extras,return_time:returnTime,base_before_discount:quote.newGross,rental_extensions:[...history,extension]};
 // Preserve the historical discount source and one-time benefit; only an
 // actually applied percentage may grow on the separately added paid days.
 if(extras.discount&&typeof extras.discount==="object"||quote.discountAmount>0){
   const saved=extras.discount||{},discount={...saved,amount:quote.discountAmount};
   if(quote.addedDiscount>0){
     if(Number.isFinite(saved.primary_amount))discount.primary_amount=saved.primary_amount+quote.addedDiscount;
     if(["loyalty","loyalty_referral"].includes(saved.source)&&Number.isFinite(saved.loyalty_amount))discount.loyalty_amount=saved.loyalty_amount+quote.addedDiscount;
   }
   nextExtras.discount=discount;
   if(saved.source==="manual"&&quote.addedDiscount>0&&extras.manual_discount?.type==="percent"){
     nextExtras.manual_discount={...extras.manual_discount,amount:quote.discountAmount};
   }
 }
 // Existing total and extras_amount are already agreed. The settlement helper
 // supplies received-money context, not a new price for already sold extras.
 const finance:any=settlementFromBooking({...current,base_amount:quote.newBase,extras:nextExtras},catalog,defaultCatalog);
 finance.totalExtras=Number(current.extras_amount||0);
 finance.totalAmount=quote.newTotal;
 const balance=finance.receivedAmount-finance.totalAmount;
 finance.refundAmount=Math.max(0,balance);finance.dueAmount=Math.max(0,-balance);
 if(extras.settlement&&typeof extras.settlement==="object")nextExtras.settlement={...extras.settlement,expenses_amount:finance.totalAmount,refund_amount:finance.refundAmount,due_amount:finance.dueAmount,calculated_at:now};
 const {data,error}=await supabase.rpc("vacleaner_extend_rental_atomic",{
   p_booking_id:bookingId,p_expected_booking:current,p_return_date:returnDate,p_return_window:returnWindow,p_end_at:newEnd,
   p_rental_days:quote.days,p_new_base_amount:quote.newBase,p_new_total_amount:quote.newTotal,p_next_extras:nextExtras,p_actor_id:userData.user.id
 });
 if(error||!data)throw error||new Error("update_failed");
 return json({booking:data,finance,extension:{addedRentalAmount:quote.added,oldBaseAmount:quote.oldBase,newBaseAmount:quote.newBase,depositAmount:extension.deposit_amount_preserved}});
 }catch(error){
   const message=String((error as any)?.message||"service_error");console.error("vacleaner-extend-rental-v1",message);
   if(message.includes("inventory_conflict"))return json({error:"inventory_conflict"},409);
   for(const code of ["extension_conflict","extension_only_for_issued","extension_price_conflict","extension_history_conflict","invalid_resources"]){
     if(message===code)return json({error:code},409);
   }
   if(message==="forbidden")return json({error:"forbidden"},403);
   return json({error:"service_error"},500);
 }});
