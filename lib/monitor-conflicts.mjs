export function legacyIsBusy(db,now=new Date()){
 if(db.kind==='postgres')return false;
 if(!db.prepare("SELECT name FROM sqlite_master WHERE name='forward_control'").get())return false;
 const old=db.prepare('SELECT * FROM forward_control WHERE id=1').get();if(!old)return false;
 return Boolean(old.enabled||(old.lease_until&&old.lease_until>now.toISOString())||(old.revision_id&&db.prepare('SELECT snapshot_json FROM forward_progress WHERE revision_id=?').all(old.revision_id).some(r=>JSON.parse(r.snapshot_json).openTrade)));
}
export function portfolioIsBusy(db,now=new Date()){
 if(!db.prepare("SELECT name FROM sqlite_master WHERE name='portfolio_live'").get())return false;
 const p=db.prepare('SELECT * FROM portfolio_live WHERE id=1').get();
 return Boolean(p&&(p.enabled||(p.lease_until&&p.lease_until>now.toISOString())||(p.snapshot_json&&JSON.parse(p.snapshot_json).openTrade)));
}
