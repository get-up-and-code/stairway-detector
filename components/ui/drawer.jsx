'use client';
import {useEffect,useRef} from 'react';
import {X} from 'lucide-react';

export default function Drawer({open,onClose,title,children}) {
  const dialog=useRef(null);
  useEffect(()=>{
    const element=dialog.current;
    if(open&&!element.open)element.showModal();
    if(!open&&element.open)element.close();
  },[open]);
  return <dialog ref={dialog} className="settings-drawer" aria-labelledby="drawer-title" onCancel={onClose} onClick={event=>{if(event.target===event.currentTarget)onClose();}}>
    <div className="drawer-content"><header><h2 id="drawer-title">{title}</h2><button type="button" className="icon-button" aria-label="Close settings" onClick={onClose}><X size={20}/></button></header>{open&&children}</div>
  </dialog>;
}
