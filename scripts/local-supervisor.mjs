import {spawn} from 'node:child_process';
import {mkdirSync,createWriteStream,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
if(!existsSync(resolve(root,'.next/BUILD_ID'))){console.error('Run npm run build before npm run local.');process.exit(1);}
const directory=resolve(root,'data/logs');mkdirSync(directory,{recursive:true});
const output=createWriteStream(resolve(directory,'local-server.log'),{flags:'a'});let child,stopping=false,timer;
function start(){
 const stamp=new Date().toISOString();output.write(`\n[${stamp}] Starting local production server.\n`);
 child=spawn(process.execPath,[resolve(root,'node_modules/next/dist/bin/next'),'start','-H','127.0.0.1','-p',process.env.PORT||'3000'],{cwd:root,env:process.env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',chunk=>{output.write(chunk);process.stdout.write(chunk);});child.stderr.on('data',chunk=>{output.write(chunk);process.stderr.write(chunk);});
 child.on('error',()=>{console.error('Unable to launch local server.');});
 child.on('exit',code=>{if(!stopping){output.write(`[${new Date().toISOString()}] Server exited ${code}; restarting in 10 seconds.\n`);timer=setTimeout(start,10000);}});
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{stopping=true;clearTimeout(timer);child?.kill(signal);setTimeout(()=>process.exit(0),2000).unref();});
start();
