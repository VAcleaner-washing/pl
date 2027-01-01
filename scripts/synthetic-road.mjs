// Offline fixture: create a valid measured two-segment road between endpoints.
// Do not use this as a route calculator or a production coordinate source.
const rad=x=>x*Math.PI/180;
const km=(a,b)=>6371*2*Math.asin(Math.min(1,Math.sqrt(Math.sin(rad(b[1]-a[1])/2)**2+Math.cos(rad(a[1]))*Math.cos(rad(b[1]))*Math.sin(rad(b[0]-a[0])/2)**2)));
export function syntheticRoad(end,meters,start=[34.5220309,49.5590151]){
 if(!Number.isFinite(meters)||meters<=0||meters/1000<km(start,end))return [start,end];
 const mid=[(start[0]+end[0])/2,(start[1]+end[1])/2],point=offset=>[mid[0]+offset,mid[1]];
 let lo=0,hi=.5;for(let i=0;i<64;i++){const m=(lo+hi)/2,p=point(m);if(km(start,p)+km(p,end)<meters/1000)lo=m;else hi=m;}
 return [start,point((lo+hi)/2),end]
}
