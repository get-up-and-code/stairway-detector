'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

export default function SettingsPresets({config,execution,onLoad,onSaved,initialPresets,loading,initialError}) {
  const [presets,setPresets]=useState(initialPresets),[selected,setSelected]=useState(initialPresets[0]?.id??''),[name,setName]=useState(initialPresets[0]?.name??''),[busy,setBusy]=useState(false),[message,setMessage]=useState(initialError),[confirmDelete,setConfirmDelete]=useState(false);  const preset=presets.find(p=>p.id===selected);
  async function save(update=false) {
    setBusy(true);setMessage('');setConfirmDelete(false);
    try {
      const response=await fetch('/api/presets',{method:update?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...(update?{id:selected}:{}),name,config,execution})});
      const data=await response.json();if(!response.ok)throw new Error(data.error);
      setPresets(current=>[...current.filter(p=>p.id!==data.preset.id),data.preset].sort((a,b)=>a.name.localeCompare(b.name)));setSelected(data.preset.id);setName(data.preset.name);onSaved(data.preset);setMessage(`Saved “${data.preset.name}” in SQLite.`);
    }catch(error){setMessage(error.message);}finally{setBusy(false);}
  }
  async function remove() {
    setBusy(true);setMessage('');
    try {
      const response=await fetch(`/api/presets?id=${encodeURIComponent(selected)}`,{method:'DELETE'});const data=await response.json();if(!response.ok)throw new Error(data.error);
      setPresets(current=>current.filter(p=>p.id!==selected));setSelected('');setName('');setMessage('Preset deleted. Active settings remain applied.');
    }catch(error){setMessage(error.message);}finally{setBusy(false);setConfirmDelete(false);}
  }
  return <section className="panel preset-panel"><div><h2>Saved settings</h2><p>Detector and backtest assumptions. Symbols, candles and test dates stay as selected.</p></div><div className="preset-controls">
    <label>Preset<select aria-label="Saved settings preset" disabled={busy||loading} value={selected} onChange={e=>{const id=e.target.value;setSelected(id);setName(presets.find(p=>p.id===id)?.name??'');setConfirmDelete(false);setMessage('');}}><option value="">Choose a preset</option>{presets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <Button variant="outline" disabled={busy||loading||!preset} onClick={()=>{onLoad(preset);setConfirmDelete(false);setMessage(`Loaded “${preset.name}”.`);}}>Load</Button>
    <label>Name<input aria-label="Preset name" maxLength={80} value={name} disabled={busy||loading} onChange={e=>setName(e.target.value)}/></label>
    <Button disabled={busy||loading||!name.trim()} onClick={()=>save()}>Save as new</Button><Button variant="outline" disabled={busy||loading||!preset||!name.trim()} onClick={()=>save(true)}>Update</Button>
    <Button variant="outline" disabled={busy||loading||!preset} onClick={()=>setConfirmDelete(true)}>Delete</Button>
  </div>{confirmDelete&&<div className="preset-delete" role="alert"><span>Delete “{preset?.name}”?</span><Button variant="outline" onClick={remove} disabled={busy||loading}>Confirm delete</Button><Button variant="ghost" onClick={()=>setConfirmDelete(false)} disabled={busy||loading}>Cancel</Button></div>}{message&&<p className="data-message" role="status">{message}</p>}</section>;
}

