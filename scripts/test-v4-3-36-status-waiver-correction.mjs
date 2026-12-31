import fs from 'node:fs';
import assert from 'node:assert/strict';

const status=fs.readFileSync('supabase/functions/vacleaner-status-correction-v1/index.ts','utf8');
const sql=fs.readFileSync('supabase/migrations/20261231070600_vacleaner_atomic_status_correction.sql','utf8');
const admin=fs.readFileSync('assets/admin-v250.js','utf8');
const spec=fs.readFileSync('docs/VAcleaner-SYSTEM-SPEC.md','utf8');

let pass=0;
const ok=(condition,label)=>{assert.ok(condition,label);pass++;console.log('PASS',label)};

ok(status.includes('const prepaymentSatisfied = current.prepayment_paid === true || currentExtras?.prepayment_waiver?.active === true'),'status correction accepts active prepayment waiver as payment prerequisite');
ok(status.includes('nextStatus === "confirmed" && !prepaymentSatisfied'),'confirmed correction uses normalized prepayment prerequisite');
ok(status.includes('nextStatus === "issued" && (!prepaymentSatisfied || current.deposit_paid !== true)'),'issued correction requires deposit plus paid-or-waived prepayment');
ok(sql.includes("v_existing.status='completed' and p_target_status='issued'"),'completed to issued rollback remains supported');
ok(sql.includes('deposit_returned=case when v_reverse_issue or v_reopen then false')&&sql.includes('return_payment_paid=case when v_reopen then false'),'completed rollback reopens settlement without erasing finance history');
ok(admin.includes("err.message==='issue_payment_required'?'Для статусу «Видана» потрібен отриманий залоговий платіж і або передоплата, або оформлене звільнення від передоплати.'"),'raw issue_payment_required is translated for manager');
ok(admin.includes("err.message==='prepayment_required'?'Для статусу «Підтверджена» потрібна передоплата або оформлене звільнення від передоплати.'"),'raw prepayment_required is translated for manager');
ok(spec.includes('STATUS-CORR-002')&&spec.includes('prepayment_waiver'),'System Spec records waiver-aware status correction');

console.log(`v4.3.36 status waiver correction: ${pass}/${pass} OK`);
