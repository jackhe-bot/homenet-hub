// Shared by the browser editor and the server. Syntax targets Mihomo v1.19.33.
export const RULE_POLICIES = ['DIRECT','PROXY','AUTO','REJECT','REJECT-DROP','PASS','COMPATIBLE'];
export const RULE_TYPES = [
  ['DOMAIN','完整域名','example.com'],['DOMAIN-SUFFIX','域名后缀','example.com'],['DOMAIN-KEYWORD','域名关键词','example'],['DOMAIN-WILDCARD','域名通配符','*.example.com'],['DOMAIN-REGEX','域名正则','^ads\\.example\\.com$'],
  ['IP-CIDR','目标 IP 网段','192.0.2.0/24'],['IP-CIDR6','目标 IPv6 网段','2001:db8::/32'],['IP-SUFFIX','目标 IP 后缀','8.8.8.8/24'],['SRC-IP-CIDR','来源 IP 网段','192.0.2.10/32'],['SRC-IP-SUFFIX','来源 IP 后缀','192.0.2.10/8'],
  ['GEOIP','目标国家或地区','CN'],['SRC-GEOIP','来源国家或地区','CN'],['GEOSITE','域名地理数据','cn'],['IP-ASN','目标自治系统','13335'],['SRC-IP-ASN','来源自治系统','13335'],
  ['DST-PORT','目标端口','80/443'],['SRC-PORT','来源端口','10000-20000'],['IN-PORT','入站端口','7890'],['NETWORK','网络协议','TCP'],['DSCP','DSCP 标记','4'],['UID','Linux 用户 ID','1000'],
  ['PROCESS-NAME','进程名称','chrome.exe'],['PROCESS-PATH','进程完整路径','C:\\Program Files\\App\\app.exe'],['PROCESS-NAME-WILDCARD','进程名称通配符','*telegram*'],['PROCESS-PATH-WILDCARD','进程路径通配符','/usr/*/curl'],['PROCESS-NAME-REGEX','进程名称正则','(?i)chrome'],['PROCESS-PATH-REGEX','进程路径正则','(?i).*chrome.*'],
  ['IN-TYPE','入站类型','HTTP/SOCKS'],['IN-USER','入站用户','alice/bob'],['IN-NAME','入站名称','my-listener'],['REMATCH-NAME','重匹配名称','rematch1'],['RULE-SET','引用规则源','grp_example_0'],
  ['AND','同时满足','((DOMAIN,example.com),(NETWORK,TCP))'],['OR','满足任一','((DOMAIN,example.com),(DST-PORT,443))'],['NOT','排除条件','((DOMAIN,example.com))'],['MATCH','最终兜底',''],
].filter(([value])=>value!=='UID').map(([value,label,example]) => ({value,label,example}));
const TYPES = new Set(RULE_TYPES.map(t=>t.value));
const OPTIONS = new Set(['IP-CIDR','IP-CIDR6','IP-SUFFIX','IP-ASN','GEOIP','RULE-SET']);
const reject = (message) => { throw new Error(message); };
const scalar = (value, max=1024) => {
  if(value!==null&&typeof value==='object')reject('规则字段须为文字');
  const s=String(value ?? '').trim();
  if (s.length>max || /[\x00-\x1f\x7f]/.test(s)) reject('内容过长或包含换行 / 控制字符');
  return s;
};

function domain(value, wildcard=false) {
  let input=value.toLowerCase().replace(/\.$/,'');
  if (wildcard) {
    if (!/^[a-z0-9*?_.-]+$/.test(input) || input.includes('..') || input.length>253) reject('域名通配符只允许字母、数字、点、短横线、* 和 ?');
    return input;
  }
  let host;
  try { const u=new URL('http://'+input); if(u.pathname!=='/'||u.port||u.username||u.password||u.search||u.hash)reject('域名不能含路径或端口');host=u.hostname; } catch { reject('请输入有效域名'); }
  if (!host || host.length>253 || !host.split('.').every(l=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l)))reject('请输入有效域名');
  return host;
}

function cidr(value, ipv6Only=false) {
  const a=value.split('/');if(a.length!==2||!/^\d{1,3}$/.test(a[1]))reject('请输入 IP/掩码，例如 192.0.2.0/24');
  const v6=a[0].includes(':'), bits=Number(a[1]);
  if(bits>(v6?128:32)||ipv6Only&&!v6)reject('网段掩码或 IP 地址族不正确');
  if(v6){try{if(!/^[0-9a-f:.]+$/i.test(a[0]))throw Error();new URL('http://['+a[0]+']/');}catch{reject('IPv6 地址不正确');}}
  else if(!/^\d+\.\d+\.\d+\.\d+$/.test(a[0])||!a[0].split('.').every(n=>/^(?:0|[1-9]\d{0,2})$/.test(n)&&Number(n)<=255))reject('IPv4 地址不正确');
  return a[0].toLowerCase()+'/'+bits;
}

function ranges(value,max) {
  if(!value.split('/').every(p=>{const r=p.split('-');return r.length<=2&&r.every(n=>/^\d+$/.test(n)&&Number(n)>=0&&Number(n)<=max)&&(r.length===1||Number(r[0])<=Number(r[1]));}))reject('范围格式不正确，可用 / 分隔以及 起点-终点');
  return value;
}

function regex(value) {
  if(value.length>256||/\(\?(?:[=!]|<[=!])/.test(value))reject('正则须使用 RE2 常用语法，不支持回溯引用或前后断言');
  let inClass=false;
  for(let i=0;i<value.length;i++){
    if(value[i]==='\\'){
      const c=value[++i];
      if(/[A-Za-z0-9]/.test(c)&&(!'dDsSwWbBfnrtvAzx'.includes(c)||c==='x'&&!/^[0-9a-f]{2}/i.test(value.slice(i+1))))reject('正则包含不支持的转义，请使用 RE2 常用语法');
      if(inClass&&'bBAz'.includes(c))reject('字符类中不支持锚点或边界转义');
    }else if(value[i]==='[')inClass=true;else if(value[i]===']')inClass=false;
  }
  if(/\{(\d+)\}/g.test(value)&&[...value.matchAll(/\{(\d+)\}/g)].some(m=>Number(m[1])>1000))reject('RE2 单次重复次数不能超过 1000');
  let check=value.replace(/^(?:\(\?[imsU-]+\))+/,'').replace(/\(\?P</g,'(?<').replace(/\\A/g,'^').replace(/\\z/g,'$');
  try{new RegExp(check);}catch{reject('正则表达式格式不正确（内联标志请置于开头）');}
  return value;
}

// Commas inside a logical expression, regex group or quantifier stay in payload.
export function splitRuleFields(value) {
  const out=[];let current='',depth=0,braces=0,brackets=0,escaped=false;
  for(const ch of value){
    if(escaped){current+=ch;escaped=false;continue;}
    if(ch==='\\'){current+=ch;escaped=true;continue;}
    if(ch==='[')brackets++;if(ch===']')brackets--;
    if(!brackets){if(ch==='(')depth++;if(ch===')')depth--;if(ch==='{')braces++;if(ch==='}')braces--;}
    if(depth<0||brackets<0||braces<0)reject('规则括号不匹配');
    if(ch===','&&!depth&&!braces&&!brackets){out.push(current.trim());current='';}else current+=ch;
  }
  if(depth||brackets||braces||escaped)reject('规则括号或转义不完整');out.push(current.trim());return out;
}

function condition(expression, depth=0) {
  if(depth>4)reject('逻辑规则最多嵌套 4 层');
  if(!expression.startsWith('(')||!expression.endsWith(')'))reject('每个逻辑条件须使用括号包围');
  const parts=splitRuleFields(expression.slice(1,-1)),type=parts.shift()?.toUpperCase();
  if(type==='MATCH'||type==='SUB-RULE')reject('逻辑条件不支持 MATCH 或未定义的子规则');
  const content=parts.shift() || '', options=parts;
  return normalizeManualRule({type,content,policy:'DIRECT',options,position:'prepend'},depth+1);
}

export function normalizeManualRule(input, depth=0) {
  if(depth>4)reject('逻辑规则最多嵌套 4 层');
  if(typeof input==='string')return parseManualRuleLine(input);
  const type=scalar(input?.type,50).toUpperCase(),policy=scalar(input?.policy || 'DIRECT',50).toUpperCase();
  let content=scalar(input?.content ?? input?.payload);
  const position=input?.position || 'prepend';
  if(!Array.isArray(input?.options ?? []))reject('附加选项应为列表');
  const options=[...new Set(input?.options || [])];
  if(!TYPES.has(type))reject('不支持的规则类型；UID 仅限 Linux/Android，SUB-RULE 需要子规则配置');
  if(!RULE_POLICIES.includes(policy))reject('请选择已有策略 DIRECT / PROXY / AUTO 或内置处理策略');
  if(!['prepend','append'].includes(position))reject('规则位置不正确');
  if(!Array.isArray(input?.options ?? [])||options.some(x=>!['no-resolve','src'].includes(x))||options.length&&!OPTIONS.has(type))reject('附加选项只适用于目标 IP 或 RULE-SET 规则');
  if(type==='MATCH'){if(content||options.length||position!=='append')reject('MATCH 没有内容，只能作为最后一条后置兜底规则');}
  else if(!content)reject('请输入规则内容');
  else if(['AND','OR','NOT'].includes(type)){
    if(!content.startsWith('(')||!content.endsWith(')'))reject('逻辑规则须使用 ((类型,内容),(类型,内容))');
    const children=splitRuleFields(content.slice(1,-1));
    if(type==='NOT'?children.length!==1:children.length<2||children.length>16)reject(type==='NOT'?'NOT 仅允许一个条件':'AND / OR 允许 2–16 个条件');
    content='('+children.map(x=>{const r=condition(x,depth);return '('+[r.type,r.content,...r.options].join(',')+')';}).join(',')+')';
  } else if(['DOMAIN','DOMAIN-SUFFIX'].includes(type))content=domain(content);
  else if(type==='DOMAIN-WILDCARD')content=domain(content,true);
  else if(type==='DOMAIN-KEYWORD'){if(!/^[a-z0-9_.-]{1,253}$/i.test(content))reject('域名关键词格式不正确');content=content.toLowerCase();}
  else if(type.endsWith('-REGEX'))content=regex(content);
  else if(['IP-CIDR','IP-CIDR6','IP-SUFFIX','SRC-IP-CIDR','SRC-IP-SUFFIX'].includes(type))content=cidr(content,type==='IP-CIDR6');
  else if(['GEOIP','SRC-GEOIP'].includes(type)){if(!/^(?:[a-z]{2}|LAN)$/i.test(content))reject('请输入两位国家代码或 LAN');content=content.toUpperCase();}
  else if(type==='GEOSITE'){if(!/^[a-z0-9][a-z0-9_@!.-]{0,100}$/i.test(content))reject('Geosite 数据名称不正确');content=content.toLowerCase();}
  else if(['IP-ASN','SRC-IP-ASN'].includes(type)){if(!/^\d+$/.test(content)||Number(content)<1||Number(content)>4294967295)reject('ASN 应为 1–4294967295 的整数');}
  else if(['DST-PORT','SRC-PORT','IN-PORT'].includes(type))content=ranges(content,65535);
  else if(type==='UID')content=ranges(content,4294967295);
  else if(type==='DSCP'){if(!/^\d+$/.test(content)||Number(content)>63)reject('DSCP 应为 0–63 的整数');}
  else if(type==='NETWORK'){content=content.toUpperCase();if(!['TCP','UDP'].includes(content))reject('网络协议仅允许 TCP 或 UDP');}
  else if(type==='IN-TYPE'){content=content.toUpperCase();if(!content.split('/').every(x=>['HTTP','HTTPS','SOCKS','SOCKS4','SOCKS5','REDIR','TPROXY','TUN','SHADOWSOCKS','VMESS','TROJAN','TUIC','HYSTERIA2'].includes(x)))reject('入站类型不正确');}
  else if(type==='RULE-SET'){if(!/^[a-zA-Z0-9_-]{1,120}$/.test(content))reject('请输入已有规则源标识');}
  else if(!type.startsWith('PROCESS-')&&!/^[^,()\[\]{}]{1,255}$/.test(content))reject('规则名称不能包含逗号、括号或配置结构');
  if(!['AND','OR','NOT'].includes(type)&&content.includes(','))reject('普通规则内容不能包含逗号；正则范围可写为等价的不含逗号形式');
  return {type,content,policy,position,options};
}

export function formatManualRule(rule) {
  return [rule.type,...(rule.type==='MATCH'?[]:[rule.content]),rule.policy,...(rule.options || [])].join(',');
}

export function parseManualRuleLine(value,position='prepend') {
  let text=scalar(value,4096).replace(/^-\s+/,'');
  if(text.startsWith('"')){try{text=JSON.parse(text);}catch{reject('双引号规则须使用有效 JSON 字符串转义');}}
  else if(text.startsWith("'")&&text.endsWith("'"))text=text.slice(1,-1).replace(/''/g,"'");
  const parts=splitRuleFields(text),type=parts.shift()?.toUpperCase();
  const content=type==='MATCH'?'':parts.shift(),policy=parts.shift();
  if(!policy)reject('每条规则必须填写处理策略');
  return normalizeManualRule({type,content,policy,options:parts,position});
}

export function normalizeManualRules(value) {
  if(!Array.isArray(value)||!value.length||value.length>1000)reject('请添加 1–1000 条手动规则');
  const rules=value.map((row,index)=>{try{return normalizeManualRule(row);}catch(e){throw new Error(`第 ${index+1} 条：${e.message}`);}});
  const ordered=[...rules.filter(r=>r.position==='prepend'),...rules.filter(r=>r.position==='append')];
  const match=ordered.filter(r=>r.type==='MATCH');
  if(match.length>1||match.length&&ordered.at(-1).type!=='MATCH')reject('MATCH 只能有一条，并须位于后置规则末尾');
  const keys=ordered.map(r=>r.position+':'+formatManualRule(r));
  if(new Set(keys).size!==keys.length)reject('同一位置存在完全重复的规则');
  return ordered;
}

export function parseManualRuleText(text,position) {
  if(String(text).length>262144)reject('批量规则文本不能超过 256 KiB');
  const rules=[];
  String(text).split(/\r?\n/).forEach((line,index)=>{if(!line.trim()||line.trim().startsWith('#'))return;try{rules.push(parseManualRuleLine(line,position));}catch(e){throw new Error(`第 ${index+1} 行：${e.message}`);}});
  return rules;
}

export function referencedRuleProviders(rule) {
  if(rule.type==='RULE-SET')return [rule.content];
  if(!['AND','OR','NOT'].includes(rule.type))return [];
  return splitRuleFields(rule.content.slice(1,-1)).flatMap(x=>referencedRuleProviders(condition(x)));
}
