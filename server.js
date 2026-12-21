// Authoritative game server. No dependencies.
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const root=path.join(__dirname,'..'),Classes=require('../js/classes.js'),MAP=require('../js/map.js'),Sim=require('../js/player.js'),Combat=require('../js/combat.js');
const rooms=[],DT=1/60,EVSTART=+process.env.EVENT_START||30,EVWARN=+process.env.EVENT_WARN||5,LENGTH=+process.env.MATCH_SECONDS||600;
const spawn=team=>Sim.createPlayer({x:team?2050:150,y:820});
function clean(m){const b=k=>m[k]===true;return{move:Math.max(-1,Math.min(1,+m.move||0)),aim:+m.aim||0,
  pick:[0,1,2,3,4,5,6,7].includes(m.pick)?m.pick:-1,sprint:b('sprint'),jump:b('jump'),crouch:b('crouch'),jet:b('jet'),fire:b('fire'),reload:b('reload'),swap:b('swap'),ability:b('ability'),nade:b('nade')};}
const LETTERS='ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode=()=>{let c;do c=[0,0,0,0].map(()=>LETTERS[Math.floor(Math.random()*LETTERS.length)]).join('');while(rooms.some(r=>r.code===c));return c;};
function join(token,mode,room,cls){
  for(const r of rooms){const c=r.players.find(c=>c.token===token);if(c){c.gone=0;return[r,c];}}
  let r;
  if(room&&room!=='new'){r=rooms.find(r=>r.code===room&&r.players.length<4);if(!r)return null;}
  else if(!room)r=rooms.find(r=>!r.code&&r.players.length<4&&!r.over&&r.mode===mode);
  if(!r)rooms.push(r={code:room==='new'?newCode():'',mode,core:mode==='recovery'?{x:1000,y:820,by:null,idle:0}:null,players:[],time:LENGTH,score:[0,0],over:0,feed:[],ev:null,crate:null,nextEv:EVSTART,crates:0,env:{hits:0,dealt:0,kills:0,assists:0,player:null}});
  const team=r.players.filter(c=>!c.team).length<=r.players.filter(c=>c.team).length?0:1;
  let k=1;while(r.players.some(c=>c.name===(team?'Red ':'Blue ')+k))k++;
  const p=spawn(team),c={name:(team?'Red ':'Blue ')+k,token:crypto.randomUUID(),id:crypto.randomUUID().slice(0,6),team,p,s:Combat.create(p),input:clean({}),deaths:0,gone:0};
  c.s.turret=null;c.s.net=true;c.cls=Classes.CLASSES[cls]?cls:'assault';Classes.apply(c.p,c.s,c.cls);r.players.push(c);return[r,c];
}
// Arrival Events: the same for both teams, decided here on the server.
function grant(c,n){const[w,a]=[[5,8],[6,150],[7,12]][n%3];c.s.ammo[w]=a;c.s.w=w;c.s.reload=0;c.p.shield=60;c.p.hp=100;}
function events(r,live){
  if(!live)return;const e=r.ev;
  if(!e){if((r.nextEv-=DT)<=0){const pool=['supply','blackout','hazard'].filter(t=>t!==r.lastEv),type=process.env.EVENT_TYPE||pool[Math.floor(Math.random()*pool.length)];r.lastEv=type;r.ev={type,phase:'warn',t:EVWARN};}return;}
  e.t-=DT;
  if(e.phase==='warn'&&e.t<=0){e.phase='live';e.t={supply:25,blackout:20,hazard:15}[e.type];if(e.type==='supply')r.crate={x:1000,y:200,heli:-100,fall:false,life:25};}
  else if(e.phase==='live'){
    if(e.type==='supply'&&r.crate){const k=r.crate;k.heli+=420*DT;if(k.heli>=k.x){k.fall=true;k.y=Math.min(820,k.y+150*DT);}k.life-=DT;
      const who=k.fall&&r.players.find(c=>!c.gone&&!c.p.dead&&Math.abs(c.p.x-k.x)<40&&Math.abs(c.p.y-k.y)<60);
      if(who){grant(who,r.crates++);r.feed=[...r.feed.slice(-2),{text:who.name+' secured the supply',at:r.time}];r.crate=null;e.t=0;}
      else if(k.life<=0){r.crate=null;e.t=0;}}
    if(e.type==='hazard'){r.hz=(r.hz||0)-DT;if(r.hz<=0){r.hz=.5;
      for(const c of r.players)if(!c.gone&&!c.p.dead&&c.p.ground&&Math.abs(c.p.x-1000)<250){Combat.damage(r.env,c.p,7);
        if(c.p.dead){c.deaths++;r.feed=[...r.feed.slice(-2),{text:c.name+' was caught in the zone',at:r.time}];}}}}
    if(e.t<=0){r.ev=null;r.crate=null;r.nextEv=40+Math.random()*20;}
  }
}
// Data Recovery: carry the core from the middle to your base.
function recovery(r,live){
  const k=r.core,say=t=>r.feed=[...r.feed.slice(-2),{text:t,at:r.time}];
  if(k.by){
    const c=r.players.find(c=>c.id===k.by);
    if(!c||c.gone||c.p.dead){if(c){k.x=c.p.x;k.y=c.p.y;say(c.name+' dropped the core');}k.by=null;k.idle=0;}
    else{k.x=c.p.x;k.y=c.p.y;
      if(Math.abs(c.p.x-(c.team?2050:150))<90){r.score[c.team]++;c.caps=(c.caps||0)+1;say(c.name+' recovered the data');k.by=null;Object.assign(k,{x:1000,y:820,idle:0});}}
  }else if(live&&!r.over){
    k.y=Math.min(820,k.y+400*DT);
    const who=r.players.find(c=>!c.gone&&!c.p.dead&&Math.abs(c.p.x-k.x)<45&&Math.abs(c.p.y-k.y)<80);
    if(who){k.by=who.id;say(who.name+' has the core');}
    else if(k.x!==1000&&(k.idle+=DT)>25)Object.assign(k,{x:1000,y:820,idle:0});
  }
}
function tick(r){
  for(const c of r.players)if(c.gone&&(c.gone-=DT)<=0)r.players.splice(r.players.indexOf(c),1);
  const live=[0,1].every(t=>r.players.some(c=>c.team===t&&!c.gone));
  if(r.over){if((r.over-=DT)<=0){r.over=0;r.time=LENGTH;r.score=[0,0];r.feed=[];r.ev=null;r.crate=null;r.nextEv=EVSTART;if(r.core)Object.assign(r.core,{x:1000,y:820,by:null,idle:0});
    for(const c of r.players){Object.assign(c.p,spawn(c.team),{hp:100,dead:0});c.s=Object.assign(Combat.create(c.p),{turret:null,net:true});Classes.apply(c.p,c.s,c.cls);c.deaths=0;c.caps=0;}}return;}
  if(live&&(r.time-=DT)<=0)r.over=10;
  events(r,live);
  for(const c of r.players){
    const enemies=r.players.filter(o=>o.team!==c.team&&!o.gone),alive=enemies.filter(o=>!o.p.dead),kills=c.s.kills;
    c.s.dummies=enemies.map(o=>o.p);
    if(!c.p.dead&&!c.gone)Sim.update(c.p,c.input,DT,MAP);
    Combat.step(c.s,c.gone?clean({}):c.input,DT,MAP,()=>spawn(c.team));
    for(const o of alive)if(o.p.dead){o.deaths++;r.feed=[...r.feed.slice(-2),{text:`${c.name} eliminated ${o.name}`,at:r.time}];}
    if(live&&!r.over&&r.mode==='tdm')r.score[c.team]+=c.s.kills-kills;
  }
  if(r.mode==='recovery')recovery(r,live);
  if(Math.max(...r.score)>=(r.mode==='recovery'?3:25)&&!r.over)r.over=10;
}
const snapshot=r=>({sentries:r.players.flatMap(c=>c.s.sentries.map(e=>({x:e.x,y:e.y,team:c.team}))),mode:r.mode,core:r.core&&{x:r.core.x,y:r.core.y,by:r.core.by},ev:r.ev&&{type:r.ev.type,phase:r.ev.phase,t:Math.ceil(r.ev.t)},crate:r.crate,time:r.time,score:r.score,over:r.over,feed:r.feed.filter(k=>k.at-r.time<4),
  players:r.players.filter(c=>!c.gone).map(c=>({...c.p,id:c.id,name:c.name,cls:c.cls,abCd:c.s.abCd,caps:c.caps||0,team:c.team,assists:c.s.assists,dealt:c.s.dealt,accuracy:c.s.shots?Math.round(100*c.s.hits/c.s.shots):0,w:c.s.w,nades:c.s.nades,ammo:c.s.ammo,reload:c.s.reload,kills:c.s.kills,deaths:c.deaths})),
  bullets:r.players.flatMap(c=>c.s.bullets),fx:r.players.flatMap(c=>c.s.fx)});
function send(sock,obj){
  const d=Buffer.from(JSON.stringify(obj)),n=d.length;let h;
  if(n<126)h=Buffer.from([129,n]);else if(n<65536)h=Buffer.from([129,126,n>>8,n&255]);
  else{h=Buffer.alloc(10);h[0]=129;h[1]=127;h.writeBigUInt64BE(BigInt(n),2);}
  if(!sock.destroyed&&sock.writableLength<1e5)sock.write(Buffer.concat([h,d])); // drop frames on slow links
}
// Usage tracking: anonymous ids only. Live numbers stay in memory, history goes to a Google Sheet.
const S={seen:new Map(),play:{},wins:0,log:[],day:'',today:new Set()};
const MODES=['menu','solo','adventure','practice','online'],TYPES=['visit','play','win','ping'];
function track(m){
  const id=String(m.id||'').replace(/\W/g,'').slice(0,12),type=TYPES.includes(m.type)?m.type:null,mode=MODES.includes(m.mode)?m.mode:'menu';
  if(!id||!type)return;
  const now=new Date(),day=now.toISOString().slice(0,10);if(day!==S.day){S.day=day;S.today=new Set();}
  S.today.add(id);S.seen.set(id,{t:Date.now(),mode});
  if(type==='ping')return;
  if(type==='play')S.play[mode]=(S.play[mode]||0)+1;if(type==='win')S.wins++;
  const row=[now.toISOString(),id,type,mode];S.log=[row,...S.log].slice(0,40);
  if(process.env.SHEET_URL)fetch(process.env.SHEET_URL,{method:'POST',body:JSON.stringify(row)}).catch(()=>{});
}
function route(q,res){
  const u=new URL(q.url,'http://x');
  if(u.pathname==='/health'){res.writeHead(200,{'content-type':'text/plain'}).end('ok');return true;}
  if(u.pathname==='/e'&&q.method==='POST'){let b='';q.on('data',d=>{b+=d;if(b.length>400)q.destroy();});q.on('end',()=>{try{track(JSON.parse(b));}catch{}res.writeHead(204).end();});return true;}
  if(u.pathname==='/stats'){
    if(!process.env.STATS_KEY||u.searchParams.get('key')!==process.env.STATS_KEY){res.writeHead(404).end();return true;}
    const live=[...S.seen].filter(([,v])=>Date.now()-v.t<70000),by={};live.forEach(([,v])=>by[v.mode]=(by[v.mode]||0)+1);
    const fighting=rooms.reduce((n,r)=>n+r.players.filter(c=>!c.gone).length,0);
    res.writeHead(200,{'content-type':'text/html'}).end(`<meta charset=utf-8><meta name=viewport content="width=device-width"><meta http-equiv=refresh content=10><body style="font:16px system-ui;background:#101a21;color:#eee;padding:16px"><h2>Deathmatch Arrival stats</h2>
<p><b>Online now:</b> ${live.length} (${Object.entries(by).map(([k,v])=>k+' '+v).join(', ')||'nobody'})<br><b>In online fights:</b> ${fighting} players, ${rooms.length} matches<br><b>Visitors today (since ${S.day||'start'}):</b> ${S.today.size}<br>
<b>Games started since last restart:</b> ${Object.entries(S.play).map(([k,v])=>k+' '+v).join(', ')||'none'}<br><b>Wins/completions:</b> ${S.wins}</p>
<h3>Latest events (UTC)</h3><pre>${S.log.map(r=>r[0].slice(5,19).replace('T',' ')+'  '+r[1].slice(0,4)+'..  '+r[2]+'  '+r[3]).join('\n')||'none yet'}</pre><p style="opacity:.6">Totals reset when the server restarts. Permanent history is in your Google Sheet.</p>`);
    return true;}
  return false;
}
const server=http.createServer((q,res)=>{
  if(route(q,res))return;
  const u=q.url.split('?')[0],f=u==='/'?'index.html':u.slice(1);
  if(!/^(index\.html|(js|css)\/[\w.]+)$/.test(f)||!fs.existsSync(path.join(root,f)))return res.writeHead(404).end();
  let d=fs.readFileSync(path.join(root,f));
  if(f==='index.html')d=String(d).replace('<canvas','<script>window.HOSTED=1</script><canvas');
  res.writeHead(200,{'content-type':{html:'text/html',js:'text/javascript',css:'text/css'}[f.split('.').pop()]}).end(d);
});
server.on('upgrade',(q,sock)=>{
  const key=crypto.createHash('sha1').update(q.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+key+'\r\n\r\n');
  const qs=new URL(q.url,'http://x').searchParams,joined=join(qs.get('token'),qs.get('mode')==='recovery'?'recovery':'tdm',qs.get('room')||'',qs.get('class'));
  if(!joined){send(sock,{error:'Room not found or full'});return sock.end();}
  const [r,c]=joined;
  c.sock?.destroy();c.sock=sock;send(sock,{you:c.id,token:c.token,code:r.code});
  let buf=Buffer.alloc(0);
  sock.on('data',d=>{
    buf=Buffer.concat([buf,d]);
    while(buf.length>=6){
      let n=buf[1]&127,o=2;if(n===126){if(buf.length<8)return;n=buf.readUInt16BE(2);o=4;}
      if(n===127||n>1000||!(buf[1]&128))return sock.destroy();
      if(buf.length<o+4+n)return;
      const op=buf[0]&15,text=Buffer.from(buf.subarray(o+4,o+4+n).map((v,i)=>v^buf[o+i%4]));buf=buf.subarray(o+4+n);
      if(op===8)return sock.end();
      if(op===1)try{const m=clean(JSON.parse(text));for(const k of['jump','reload','swap','fire','nade','ability'])m[k]||=c.pending?.[k]||false;
        if(m.pick<0)m.pick=c.pending?.pick??-1;c.input=c.pending=m;}catch{}
    }
  });
  sock.on('error',()=>{});sock.on('close',()=>{if(c.sock===sock){c.gone=30;c.input=clean({});}});
});
let n=0,last=Date.now(),acc=0;
const timer=setInterval(()=>{
  const now=Date.now();acc+=Math.min(.25,(now-last)/1000);last=now;
  for(;acc>=DT;acc-=DT){
    for(const r of rooms){tick(r);for(const c of r.players)c.pending=null;}
    if(++n%2===0)for(const r of rooms){const s=snapshot(r);for(const c of r.players)if(!c.gone)send(c.sock,s);}
  }
  for(let i=rooms.length;i--;)if(!rooms[i].players.length)rooms.splice(i,1);
},8);
if(require.main===module)server.listen(process.env.PORT||8080,()=>console.log('Open http://<this computer IP>:'+(process.env.PORT||8080)));
module.exports={server,rooms,tick,timer};
