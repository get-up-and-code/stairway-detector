const setupKinds=new Set(['Armed','Triggered','Cancelled','Canceled','Ambiguous']);
// A cancellation archives the entire setup, not just its final event.
export function groupSetupActivity(events){
 const setups=new Map();
 for(const event of events){
  if(!setupKinds.has(event.kind))continue;
  const key=JSON.stringify([event.version_id,event.symbol,event.identity]);
  if(!setups.has(key))setups.set(key,{key,symbol:event.symbol,versionId:event.version_id,events:[]});
  setups.get(key).events.push(event);
 }
 const active=new Map(),cancelled=new Map();
 for(const setup of setups.values()){
  setup.events.sort((a,b)=>b.event_at.localeCompare(a.event_at)||b.id-a.id);
  setup.latest=setup.events[0];setup.cancelled=setup.events.some(e=>['Cancelled','Canceled'].includes(e.kind));
  const section=setup.cancelled?cancelled:active;
  if(!section.has(setup.symbol))section.set(setup.symbol,{symbol:setup.symbol,setups:[]});
  section.get(setup.symbol).setups.push(setup);
 }
 const groups=map=>[...map.values()].map(group=>({...group,setups:group.setups.sort((a,b)=>b.latest.event_at.localeCompare(a.latest.event_at)||b.latest.id-a.latest.id)})).sort((a,b)=>b.setups[0].latest.event_at.localeCompare(a.setups[0].latest.event_at)||a.symbol.localeCompare(b.symbol));
 return {active:groups(active),cancelled:groups(cancelled)};
}
