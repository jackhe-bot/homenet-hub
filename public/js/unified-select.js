/** Shared, keyboard accessible select presentation. Original select remains the form source. */
let installed=false,sequence=0,current=null;
const controls=new WeakMap();
export function installUnifiedSelects(){
 if(installed)return;installed=true;
 const close=()=>{if(!current)return;current.trigger.setAttribute('aria-expanded','false');current.menu.remove();current=null;};
 function position(){if(!current)return;const {trigger,menu}=current,r=trigger.getBoundingClientRect();if(!trigger.isConnected){close();return;}const width=Math.min(innerWidth-16,Math.max(r.width,176));menu.style.width=width+'px';menu.style.left=Math.max(8,Math.min(r.left,innerWidth-width-8))+'px';const below=innerHeight-r.bottom-12,above=r.top-12;const top=below<160&&above>below;const max=Math.max(90,Math.min(280,top?above:below));menu.style.maxHeight=max+'px';menu.style.top=(top?Math.max(8,r.top-Math.min(menu.scrollHeight,max)-6):r.bottom+6)+'px';}
 function open(select,trigger){
  if(select.disabled)return;
  if(current?.select===select){close();return;}close();
  const menu=document.createElement('div');menu.className='unified-select-menu';menu.id=trigger.getAttribute('aria-controls');menu.setAttribute('role','listbox');menu.setAttribute('aria-label',trigger.getAttribute('aria-label'));
  [...select.options].forEach((option,index)=>{const b=document.createElement('button');b.type='button';b.className='unified-select-option';b.setAttribute('role','option');b.setAttribute('aria-selected',String(index===select.selectedIndex));b.disabled=option.disabled||option.parentElement?.disabled===true;b.dataset.optionIndex=index;b.textContent=option.textContent;const check=document.createElement('span');check.className='unified-select-check';check.textContent='✓';check.setAttribute('aria-hidden','true');b.append(check);b.addEventListener('click',()=>{select.selectedIndex=index;select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));controls.get(select)?.sync();close();if(trigger.isConnected)trigger.focus();});menu.append(b);});
  document.body.append(menu);current={select,trigger,menu};trigger.setAttribute('aria-expanded','true');position();
  const focus=menu.querySelector('[aria-selected="true"]:not(:disabled)')||menu.querySelector('button:not(:disabled)');focus?.focus({preventScroll:true});focus?.scrollIntoView({block:'nearest'});
  menu.addEventListener('keydown',e=>{const options=[...menu.querySelectorAll('button:not(:disabled)')],i=options.indexOf(document.activeElement);if(e.key==='Escape'){e.preventDefault();close();trigger.focus();}else if(e.key==='Tab'){close();}else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();options[e.key==='Home'?0:e.key==='End'?options.length-1:(i+(e.key==='ArrowDown'?1:-1)+options.length)%options.length]?.focus();}else if(e.key.length===1){const found=options.find(b=>b.textContent.toLowerCase().startsWith(e.key.toLowerCase()));found?.focus();}});
 }
 function enhance(select){
  if(select.multiple||select.hidden||select.size>1)return;
  const existing=controls.get(select);if(existing){existing.sync();return;}
  const wrap=document.createElement('span');wrap.className='unified-select';if(select.closest('.field,.field-inline'))wrap.classList.add('unified-select-field');
  select.before(wrap);wrap.append(select);select.classList.add('unified-select-native');select.setAttribute('aria-hidden','true');select.tabIndex=-1;
  const trigger=document.createElement('button');trigger.type='button';trigger.className='unified-select-trigger';trigger.setAttribute('role','combobox');trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls','unified-select-options-'+(++sequence));
  const text=document.createElement('span');text.className='unified-select-text';trigger.append(text);const arrow=document.createElement('span');arrow.className='unified-select-arrow';arrow.textContent='⌄';arrow.setAttribute('aria-hidden','true');trigger.append(arrow);wrap.append(trigger);
  const label=select.getAttribute('aria-label')||select.labels?.[0]?.textContent?.trim()||select.closest('.field')?.querySelector('label')?.textContent?.trim()||select.name||'选择选项';trigger.setAttribute('aria-label',label);
  const sync=()=>{const value=select.selectedOptions[0]?.textContent||'请选择';if(text.textContent!==value)text.textContent=value;trigger.disabled=select.disabled;};controls.set(select,{trigger,sync});sync();
  trigger.addEventListener('click',()=>open(select,trigger));trigger.addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();open(select,trigger);}});
  select.addEventListener('change',sync);select.addEventListener('focus',()=>trigger.focus());select.addEventListener('invalid',e=>{e.preventDefault();trigger.focus();trigger.setAttribute('aria-invalid','true');trigger.title=select.validationMessage;});select.addEventListener('change',()=>{trigger.removeAttribute('aria-invalid');trigger.removeAttribute('title');});
 }
 function scan(root){if(root.nodeType!==1)return;if(root.matches('select'))enhance(root);root.querySelectorAll?.('select').forEach(enhance);}
 scan(document.body);
 const observer=new MutationObserver(records=>{if(current&&!current.trigger.isConnected)close();for(const r of records){const s=r.target.closest?.('select');if(s)enhance(s);for(const node of r.addedNodes)scan(node);}});
 observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','selected']});
 document.addEventListener('click',e=>{if(current&&!current.menu.contains(e.target)&&!current.trigger.contains(e.target))close();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&current){const trigger=current.trigger;close();trigger.focus();}});
 document.addEventListener('scroll',e=>{if(current&&!current.menu.contains(e.target))close();},true);window.addEventListener('resize',close);
 document.addEventListener('reset',()=>setTimeout(()=>document.querySelectorAll('select').forEach(enhance),0));
}
