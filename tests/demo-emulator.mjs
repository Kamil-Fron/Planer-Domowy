// Local only. No Firebase config, .env, CLI login, credentials, imports or exports.
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const staging = dirname(fileURLToPath(import.meta.url));
const root = dirname(staging);
const cache = join(root, 'node_modules', '.cache');
const javaFolder = join(cache, 'planer-emulator');
const jarFolder = join(homedir(), '.cache', 'firebase', 'emulators');
export const projectId = 'demo-planer-audit';
export const host = '127.0.0.1';

function emulatorFiles() {
  const localJre = existsSync(javaFolder) && readdirSync(javaFolder).find(v => /^jdk-21[.0-9+]+-jre$/.test(v));
  const command = process.platform === 'win32' ? 'java.exe' : 'java';
  const java = localJre ? join(javaFolder, localJre, 'bin', command)
    : process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', command) : command;
  const jar = process.env.PLANER_EMULATOR_JAR || join(jarFolder, 'cloud-firestore-emulator-v1.22.0.jar');
  if (!existsSync(jar)) throw Error('Set PLANER_EMULATOR_JAR to an installed Firestore emulator (tested on 1.22.0).');
  return {java, jar:resolve(jar)};
}

function fields(data) {
  return Object.fromEntries(Object.entries(data).map(([k,v])=>[k,value(v)]));
}

function value(v) {
  if(v===null)return {nullValue:null};
  if(typeof v==='boolean')return {booleanValue:v};
  if(typeof v==='string')return {stringValue:v};
  if(Number.isSafeInteger(v))return {integerValue:String(v)};
  if(Number.isFinite(v))return {doubleValue:v};
  if(Array.isArray(v))return {arrayValue:{values:v.map(value)}};
  if(v && Object.getPrototypeOf(v)===Object.prototype)return {mapValue:{fields:fields(v)}};
  throw Error('Bad demo fixture');
}

// Only accepts a port, never a caller-provided endpoint or project ID.
export async function startDemo(port=18088, customRules) {
  if(!Number.isInteger(port) || port<1024 || port>65535) throw Error('Bad demo port');
  const {java,jar} = emulatorFiles();
  const url = 'http://'+host+':'+port;
  const source = customRules ? resolve(customRules) : join(staging,'demo-household.rules');
  if(!source.startsWith(staging+(process.platform==='win32'?'\\':'/')) || !source.endsWith('.rules')) throw Error('Use staging rules only');
  const rules = readFileSync(source,'utf8').replace(
    '// INSERT_FINANCE_FRAGMENT',()=>readFileSync(join(staging,'finansista-offline','firebase-rules-fragment.rules'),'utf8'));
  mkdirSync(cache,{recursive:true});
  const temp = mkdtempSync(join(cache,'planer-demo-'));
  const rulesPath = join(temp,'synthetic.rules');
  writeFileSync(rulesPath,rules);
  const child = spawn(java,['-Duser.language=en','-Duser.country=US','-XX:-UsePerfData','-Djava.io.tmpdir='+temp,'-jar',jar,'--host',host,'--port',String(port),
    '--project_id',projectId,'--single_project_mode','--single_project_mode_error','--rules',rulesPath],
    {cwd:temp,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,
      SystemRoot:process.env.SystemRoot,TEMP:temp,TMP:temp}});
  let log='', failure=null, closed=false;
  const onLog = chunk=>{
    log=(log+chunk.toString()).slice(-4000);
  };
  child.stdout.on('data',onLog);
  child.stderr.on('data',onLog);
  const stop = ()=>{if(child.exitCode===null && !child.killed)child.kill();};
  process.once('exit',stop);
  const exited = new Promise(resolve=>{
    child.once('error',e=>{failure=e;});
    child.once('close',()=>{closed=true;resolve();});
  });
  async function close() {
    stop();
    await exited;
    process.off('exit',stop);
    if(existsSync(rulesPath))unlinkSync(rulesPath);
    if(existsSync(temp) && !readdirSync(temp).length)rmdirSync(temp);
  }
  async function seed(path,data) {
    if(closed || child.killed || !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)+$/.test(path) || path.split('/').length%2)
      throw Error('Bad demo seed path or stopped emulator');
    const result = await fetch(url+'/v1/projects/'+projectId+'/databases/(default)/documents/'+path,{
      method:'PATCH', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/json', Authorization:'Bearer owner'}, // emulator-only admin marker
      body:JSON.stringify({fields:fields(data)})});
    if(!result.ok)throw Error('Local demo fixture failed ('+result.status+'): '+(await result.text()).slice(0,1000));
  }
  try {
    for(let i=0;i<300;i++){
      if(failure || closed)break;
      if(/Dev App Server is now running|API endpoint: http:\/\//.test(log)){
        const response = await fetch(url+'/',{redirect:'error',signal:AbortSignal.timeout(2500)}).catch(()=>null);
        if(response?.ok && !closed)return {host,port,projectId,seed,close};
      }
      await delay(100);
    }
    throw failure || Error('Local emulator unavailable. '+log.slice(-1400));
  } catch(e) { await close(); throw e; }
}
