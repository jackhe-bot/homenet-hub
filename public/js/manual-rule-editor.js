import {esc} from './components.js';
import {RULE_TYPES,RULE_POLICIES,normalizeManualRule,normalizeManualRules,formatManualRule,parseManualRuleText} from './manual-rule-model.js';

export function manualRuleEditorHtml() {
  return `<section class="mr-shell" aria-label="手动规则编辑器">
    <div class="mr-toolbar"><div><strong>有序规则</strong><span class="muted" id="mr-count">0 条</span></div><button type="button" class="btn btn-tonal btn-sm" id="mr-advanced-toggle">高级批量编辑</button></div>
    <p class="hint mr-priority">公司 / 家庭直连和私网规则优先；前置规则在公共分流之前，后置规则在最终兜底之前。DIRECT 的完整域名 / 后缀使用系统 DNS；正则、逻辑等公司 DNS 请用直连分组维护。</p>
    <div class="mr-workbench" id="mr-normal">
      <div class="mr-composer">
        <div class="field"><label for="mr-type">规则类型</label><select id="mr-type">${RULE_TYPES.map(t=>`<option value="${t.value}">${esc(t.label)}（${t.value}）</option>`).join('')}</select></div>
        <div class="field"><label for="mr-content">规则内容</label><textarea id="mr-content" rows="3" class="mono" maxlength="1024" spellcheck="false" placeholder="example.com"></textarea><span class="hint" id="mr-type-hint"></span></div>
        <div class="field"><label for="mr-policy">代理策略</label><select id="mr-policy">${RULE_POLICIES.map(p=>`<option>${p}</option>`).join('')}</select></div>
        <div class="mr-options"><label><input type="checkbox" id="mr-no-resolve" /> 不主动解析（no-resolve）</label><label><input type="checkbox" id="mr-src" /> 匹配来源 IP（src）</label></div>
        <div class="mr-add-actions"><button type="button" class="btn btn-primary" id="mr-prepend">↑ 添加前置规则</button><button type="button" class="btn btn-accent-outline" id="mr-append">↓ 添加后置规则</button></div>
        <div id="mr-edit-actions" class="mr-edit-actions" hidden><span id="mr-edit-label"></span><button type="button" class="btn btn-primary" id="mr-update">更新当前规则</button><button type="button" class="btn btn-tonal" id="mr-edit-cancel">取消编辑</button></div>
        <p class="hint">GEOSITE / GEOIP / ASN 依赖客户端地理数据。进程规则依赖客户端权限与进程识别。UID 仅限 Linux / Android，当前 Windows 配置不生成；SUB-RULE 需另行定义子规则。</p>
      </div>
      <div class="mr-list-pane"><label class="mr-filter"><span class="sr-only">筛选规则</span><input type="search" id="mr-filter" placeholder="筛选内容、类型或策略" /></label><div class="mr-rule-list" id="mr-list" aria-label="有序规则列表"></div></div>
    </div>
    <div class="mr-advanced" id="mr-advanced" hidden>
      <p class="hint">每行一条 TYPE,内容,策略；可粘贴带 “- ” 的列表。空行与 # 注释忽略。MATCH 只可放在后置末尾。应用后仍须保存分组才会生效。</p>
      <div class="mr-batch-grid"><div class="field"><label for="mr-prepend-text">前置规则</label><textarea id="mr-prepend-text" class="mono" rows="12" spellcheck="false"></textarea></div><div class="field"><label for="mr-append-text">后置规则</label><textarea id="mr-append-text" class="mono" rows="12" spellcheck="false"></textarea></div></div>
      <div class="mr-batch-actions"><button type="button" class="btn btn-primary btn-sm" id="mr-batch-apply">校验并应用到列表</button><button type="button" class="btn btn-tonal btn-sm" id="mr-batch-cancel">放弃批量修改</button></div>
    </div>
    <p class="mr-error text-danger" id="mr-error" role="status" aria-live="polite"></p>
  </section>`;
}

export function mountManualRuleEditor(root, initialRules=[]) {
  let rules=initialRules.length ? normalizeManualRules(structuredClone(initialRules)) : [];
  let editing=-1,advanced=false;
  const $=s=>root.querySelector(s),error=message=>{$('#mr-error').textContent=message || '';};
  const type=$('#mr-type'),content=$('#mr-content'),policy=$('#mr-policy');
  const notify=()=>root.dispatchEvent(new CustomEvent('manual-rules-change',{bubbles:true}));
  function typeChanged() {
    const info=RULE_TYPES.find(t=>t.value===type.value);
    content.placeholder=info?.example || '';content.disabled=type.value==='MATCH';
    if(type.value==='MATCH')content.value='';
    const allowed=['IP-CIDR','IP-CIDR6','IP-SUFFIX','IP-ASN','GEOIP','RULE-SET'].includes(type.value);
    for(const id of ['#mr-no-resolve','#mr-src']){const check=$(id);check.disabled=!allowed;if(!allowed)check.checked=false;}
    $('#mr-prepend').disabled=type.value==='MATCH';
    $('#mr-type-hint').textContent=type.value==='MATCH'?'最终兜底：后置列表仅能保留一条 MATCH。':type.value==='RULE-SET'?'填写 GitHub 来源标识；模板必须同时选择对应 GitHub 分组。':['AND','OR','NOT'].includes(type.value)?'填写条件表达式，例如 '+info.example:type.value.endsWith('REGEX')?'使用 RE2 常用语法；不支持回溯引用、前后断言或含逗号的表达式。':'';
  }
  function readInput(position) {
    return normalizeManualRule({type:type.value,content:content.value,policy:policy.value,position,options:[...($('#mr-no-resolve').checked?['no-resolve']:[]),...($('#mr-src').checked?['src']:[])]});
  }
  function ordered(next) { return next.length ? normalizeManualRules(next) : []; }
  function cancelEdit() {
    editing=-1;$('#mr-edit-actions').hidden=true;$('.mr-add-actions').hidden=false;
    content.value='';error('');renderList();
  }
  function commit(next) { rules=ordered(next);error('');notify();renderList(); }
  function renderList() {
    const query=$('#mr-filter').value.trim().toLowerCase();
    const visible=rules.map((rule,index)=>({rule,index})).filter(({rule})=>(formatManualRule(rule)+' '+(rule.position==='prepend'?'前置':'后置')).toLowerCase().includes(query));
    $('#mr-count').textContent=query?`${visible.length} / ${rules.length} 条`:`${rules.length} 条`;
    $('#mr-list').innerHTML=['prepend','append'].map(position=>{
      const list=visible.filter(x=>x.rule.position===position);
      if(!list.length)return '';
      return `<section class="mr-rule-section"><h4>${position==='prepend'?'前置规则':'后置规则'} <span>${list.length}</span></h4>${list.map(({rule,index})=>{
        const prev=rules[index-1],next=rules[index+1];
        return `<article class="mr-rule ${editing===index?'is-editing':''}"><div class="mr-rule-main"><span class="mr-index mono">${index+1}</span><div><strong class="mono">${esc(rule.type==='MATCH'?'最终兜底':rule.content)}</strong><div class="mr-rule-meta"><span class="badge badge-accent">${esc(rule.type)}</span><span>${esc(rule.policy)}</span>${rule.options.map(x=>`<span class="mono">${esc(x)}</span>`).join('')}</div></div></div><div class="mr-row-actions">
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-mr-action="up" data-mr-index="${index}" aria-label="上移第 ${index+1} 条规则" ${!prev||prev.position!==position||rule.type==='MATCH'?'disabled':''}>↑</button>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-mr-action="down" data-mr-index="${index}" aria-label="下移第 ${index+1} 条规则" ${!next||next.position!==position||next.type==='MATCH'?'disabled':''}>↓</button>
          <button type="button" class="btn btn-ghost btn-sm" data-mr-action="position" data-mr-index="${index}" ${rule.type==='MATCH'?'disabled':''} aria-label="将第 ${index+1} 条改为${position==='prepend'?'后置':'前置'}">${position==='prepend'?'→ 后置':'→ 前置'}</button>
          <button type="button" class="btn btn-tonal btn-sm" data-mr-action="edit" data-mr-index="${index}" aria-label="编辑第 ${index+1} 条规则">编辑</button><button type="button" class="btn btn-ghost btn-sm" data-mr-action="delete" data-mr-index="${index}" aria-label="删除第 ${index+1} 条规则">删除</button></div></article>`;
      }).join('')}</section>`;
    }).join('') || `<div class="mr-empty">${query?'没有匹配的规则，请调整筛选内容。':'还没有手动规则。从左侧选择类型并添加；也可以使用高级批量编辑。'}</div>`;
    $('#mr-list').querySelectorAll('[data-mr-action]').forEach(button=>button.addEventListener('click',()=>{
      const index=Number(button.dataset.mrIndex),action=button.dataset.mrAction,rule=rules[index];if(!rule)return;
      try {
        if(action==='edit'){
          editing=index;type.value=rule.type;policy.value=rule.policy;content.value=rule.content;typeChanged();
          // Notify existing custom-select wrappers without replacing editor controls.
          type.dispatchEvent(new Event('change',{bubbles:true}));policy.dispatchEvent(new Event('change',{bubbles:true}));
          $('#mr-no-resolve').checked=rule.options.includes('no-resolve');$('#mr-src').checked=rule.options.includes('src');
          $('.mr-add-actions').hidden=true;$('#mr-edit-actions').hidden=false;$('#mr-edit-label').textContent=`正在编辑第 ${index+1} 条（${rule.position==='prepend'?'前置':'后置'}）`;error('');content.focus();renderList();return;
        }
        const next=structuredClone(rules);
        if(action==='delete')next.splice(index,1);
        else if(action==='up'||action==='down'){const other=index+(action==='up'?-1:1);if(!next[other]||next[other].position!==rule.position||rule.type==='MATCH'||next[other].type==='MATCH')return;[next[index],next[other]]=[next[other],next[index]];}
        else if(action==='position'){
          const moved=next.splice(index,1)[0];moved.position=rule.position==='prepend'?'append':'prepend';
          const fallback=next.findIndex(r=>r.type==='MATCH');
          if(moved.position==='prepend')next.unshift(moved);else next.splice(fallback<0?next.length:fallback,0,moved);
        }
        editing=-1;$('#mr-edit-actions').hidden=true;$('.mr-add-actions').hidden=false;commit(next);
      } catch(e){error(e.message);}
    }));
  }
  function add(position) {
    try {
      const rule=readInput(position),next=structuredClone(rules);
      if(position==='prepend')next.unshift(rule);
      else {const fallback=next.findIndex(r=>r.type==='MATCH');next.splice(fallback<0?next.length:fallback,0,rule);}
      commit(next);content.value='';content.focus();
    } catch(e){error(e.message);content.focus();}
  }
  $('#mr-prepend').addEventListener('click',()=>add('prepend'));
  $('#mr-append').addEventListener('click',()=>add('append'));
  $('#mr-update').addEventListener('click',()=>{try{if(editing<0)return;const next=structuredClone(rules);next[editing]=readInput(rules[editing].position);commit(next);cancelEdit();}catch(e){error(e.message);}});
  $('#mr-edit-cancel').addEventListener('click',cancelEdit);
  type.addEventListener('change',typeChanged);$('#mr-filter').addEventListener('input',renderList);
  content.addEventListener('keydown',event=>{if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();if(editing>=0)$('#mr-update').click();else add('prepend');}});
  function setAdvanced(value) {
    advanced=value;$('#mr-normal').hidden=value;$('#mr-advanced').hidden=!value;
    $('#mr-advanced-toggle').textContent=value?'返回可视编辑':'高级批量编辑';
  }
  function readBatch() {
    let pre,post;
    try{pre=parseManualRuleText($('#mr-prepend-text').value,'prepend');}catch(e){throw new Error('前置规则：'+e.message);}
    try{post=parseManualRuleText($('#mr-append-text').value,'append');}catch(e){throw new Error('后置规则：'+e.message);}
    return ordered([...pre,...post]);
  }
  function applyBatch() {const next=readBatch();commit(next);setAdvanced(false);cancelEdit();}
  $('#mr-advanced-toggle').addEventListener('click',()=>{
    try{if(advanced){applyBatch();return;}cancelEdit();$('#mr-prepend-text').value=rules.filter(r=>r.position==='prepend').map(formatManualRule).join('\n');$('#mr-append-text').value=rules.filter(r=>r.position==='append').map(formatManualRule).join('\n');setAdvanced(true);error('');}catch(e){error(e.message);}
  });
  $('#mr-batch-apply').addEventListener('click',()=>{try{applyBatch();}catch(e){error(e.message);}});
  $('#mr-batch-cancel').addEventListener('click',()=>{setAdvanced(false);error('');});
  typeChanged();renderList();
  return {read(){if(!advanced&&editing>=0){error('请先更新当前规则，或取消编辑，再保存分组');throw new Error('请先更新当前规则，或取消编辑');}const value=advanced?readBatch():rules;return normalizeManualRules(value);},count(){return rules.length;}};
}
