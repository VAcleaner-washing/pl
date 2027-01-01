// Deliberately not imported by the deployed handler. Contract for synthetic
// fixture exercises only. No endpoint, credentials, geocoding or pricing.
export type MockVisicomCandidate={street:string;houseNumber:string;settlement:string;lat:number;lon:number;precision:"building"|"approximate"};
export type MockVisicomReply={kind:"synthetic_fixture";candidates:MockVisicomCandidate[]};
export type MockVisicomResolution={status:"mock_unique"|"manual"|"licence_hold";routingAllowed:false};
export function inspectVisicomFixture(reply:MockVisicomReply, exactMatch:(candidate:MockVisicomCandidate)=>boolean):MockVisicomResolution{
  if(reply?.kind!=="synthetic_fixture")return {status:"licence_hold",routingAllowed:false};
  if(!Array.isArray(reply.candidates)||reply.candidates.length!==1)return {status:"manual",routingAllowed:false};
  const x=reply.candidates[0];
  if(!x||x.precision!=="building"||!Number.isFinite(x.lat)||!Number.isFinite(x.lon)||Math.abs(x.lat)>90||Math.abs(x.lon)>180||!exactMatch(x))return {status:"manual",routingAllowed:false};
  return {status:"mock_unique",routingAllowed:false};
}
