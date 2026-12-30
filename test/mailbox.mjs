// A pretend mail server for the tests. It takes letters, writes them to a folder, and can be told to misbehave.
import net from 'node:net'; import tls from 'node:tls'; import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
export function smtpd({port,dir,secure=false,starttls=true,mode='ok',key,cert,user='me@shop.test',pass='s3cret pass'}){
  mkdirSync(dir,{recursive:true}); let n=0; const log=[];
  const talk=(sock,enc)=>{ let buf='',data=null,authed=false,step=''; const say=(s)=>{log.push('S '+s);sock.write(s+'\r\n');}; if(!sock.greeted) {sock.greeted=true;say('220-hello there\r\n220 pretend ready');}
    sock.on('error',()=>{}); const on=(d)=>{ buf+=d.toString('latin1'); let i; while(true){ if(data!==null){ i=buf.indexOf('\r\n.\r\n'); if(i<0)return; data=buf.slice(0,i+2).replace(/^\.\./gm,'.'); buf=buf.slice(i+5); if(mode==='drop-after-data'){sock.destroy();return;} if(mode==='reject-data'){say('554 5.7.1 looks like spam');data=null;continue;} writeFileSync(`${dir}/m${++n}.eml`,data,'latin1'); data=null; say('250 2.0.0 taken'); continue; }
      i=buf.indexOf('\r\n'); if(i<0)return; const l=buf.slice(0,i); buf=buf.slice(i+2); log.push('C '+l);
      if(step==='u'){step='p';say('334 UGFzc3dvcmQ6');continue;} if(step==='p'){step='';authed=Buffer.from(l,'base64').toString()===pass;say(authed?'235 ok':'535 5.7.8 bad credentials');continue;}
      if(/^EHLO/.test(l)){ say('250-pretend\r\n'+(!enc&&starttls?'250-STARTTLS\r\n':'')+(enc||!starttls?`250-AUTH ${mode==='login'?'LOGIN':'PLAIN LOGIN'}\r\n`:'')+'250 SIZE 35000000'); }
      else if(l==='STARTTLS'){ say('220 go'); sock.off('data',on); const t=new tls.TLSSocket(sock,{isServer:true,key,cert}); t.greeted=true; talk(t,true); return; }
      else if(/^AUTH PLAIN/.test(l)){ const [,u,p]=Buffer.from(l.slice(11),'base64').toString().split('\0'); authed=u===user&&p===pass; say(authed?'235 ok':'535 5.7.8 bad credentials'); }
      else if(l==='AUTH LOGIN'){step='u';say('334 VXNlcm5hbWU6');}
      else if(/^MAIL/.test(l)) say(authed?(mode==='busy'?'451 4.7.1 try later':'250 ok'):'530 sign in first'); else if(/^RCPT/.test(l)) say(/nobody/.test(l)?'550 5.1.1 no such user':'250 ok'); else if(l==='DATA'){data='';say('354 go on');} else if(l==='QUIT'){say('221 bye');sock.end();} else say('250 ok'); } }; sock.on('data',on); };
  const srv=(secure?tls:net).createServer(secure?{key,cert}:{},(s)=>talk(s,secure)); srv.listen(port,'127.0.0.1'); srv.log=log; return srv; }
