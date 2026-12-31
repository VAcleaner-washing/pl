import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
});
const validBookingId = (value: unknown) => /^[0-9a-f-]{36}$/i.test(String(value ?? ""));
const cleanText = (value: unknown, max: number) => typeof value === "string" ? value.trim().replace(/[<>]/g, "").slice(0, max) : "";

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL"), serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!supabaseUrl || !serviceRoleKey || !token) return json({ error: "unauthorized" }, 401);
    const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError || !userData.user) return json({ error: "unauthorized" }, 401);
    const { data: admin } = await supabase.from("admin_users").select("user_id").eq("user_id", userData.user.id).maybeSingle();
    if (!admin) return json({ error: "forbidden" }, 403);

    const body = await request.json() as Record<string, any>;
    const bookingId = String(body.bookingId || ""), nextStatus = String(body.status || ""), reason = cleanText(body.reason, 240);
    if (!validBookingId(bookingId)) return json({ error: "invalid_booking" }, 400);
    if (!["pending", "waiting_payment", "confirmed", "issued"].includes(nextStatus)) return json({ error: "invalid_target_status" }, 400);

    const { data: current, error } = await supabase.from("vacleaner_bookings")
      .select("*,vacleaner_booking_resources(resource_code,quantity)").eq("id", bookingId).single();
    if (error || !current) return json({ error: "invalid_booking" }, 404);
    if ((Object.hasOwn(body, "expectedStatus") || Object.hasOwn(body, "expectedUpdatedAt")) &&
        (body.expectedStatus !== current.status || body.expectedUpdatedAt !== current.updated_at))
      return json({ error: "booking_edit_conflict" }, 409);
    if (current.extras?.delivery?.tariff_version === 2 && current.extras.delivery.quote_required === true && nextStatus !== "pending")
      return json({ error: "delivery_quote_required" }, 409);
    const currentStatus = String(current.status || "");
    const allowed: Record<string, string[]> = {
      waiting_payment: ["pending", "confirmed"],
      confirmed: ["pending", "waiting_payment", "issued"],
      issued: ["confirmed"],
      completed: ["issued"],
      cancelled: ["pending", "waiting_payment", "confirmed"],
    };
    if (!allowed[currentStatus]?.includes(nextStatus)) return json({ error: "invalid_transition" }, 409);
    const currentExtras = current.extras && typeof current.extras === "object" ? current.extras : {};
    const prepaymentSatisfied = current.prepayment_paid === true || currentExtras?.prepayment_waiver?.active === true;
    if (nextStatus === "confirmed" && !prepaymentSatisfied) return json({ error: "prepayment_required" }, 409);
    if (nextStatus === "issued" && (!prepaymentSatisfied || current.deposit_paid !== true)) return json({ error: "issue_payment_required" }, 409);
    if (["pending", "waiting_payment"].includes(nextStatus) && current.deposit_paid === true) return json({ error: "deposit_already_received" }, 409);

    // The service-role-only RPC rechecks the exact locked row, validates the
    // transition and payment prerequisites, and calls the reservation authority
    // within the same transaction as money flags, referral and audit updates.
    const { data, error: correctionError } = await supabase.rpc("vacleaner_correct_status_atomic", {
      p_booking_id: bookingId,
      p_expected_booking: current,
      p_target_status: nextStatus,
      p_reason: reason,
      p_actor_id: userData.user.id,
    });
    if (correctionError || !data) throw correctionError || new Error("update_failed");
    return json({ booking: data });
  } catch (error) {
    console.error("vacleaner_status_correction", error);
    const message = String((error as any)?.message || "server_error");
    if (message.includes("inventory_conflict")) return json({ error: "inventory_conflict" }, 409);
    if (message.startsWith("inventory_missing")) return json({ error: "inventory_missing" }, 409);
    if (["booking_edit_conflict", "invalid_transition", "delivery_quote_required", "prepayment_required", "issue_payment_required", "deposit_already_received", "referral_reward_already_used"].includes(message)) return json({ error: message }, 409);
    if (message === "booking_not_found") return json({ error: "invalid_booking" }, 404);
    if (message === "forbidden") return json({ error: message }, 403);
    return json({ error: "server_error" }, 500);
  }
});
