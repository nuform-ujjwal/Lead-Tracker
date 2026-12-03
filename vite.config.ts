import {Readable} from 'node:stream';
import {defineConfig,loadEnv} from 'vite';
import tailwindcss from '@tailwindcss/vite';
import {handleLeadDraft} from './api/lead-draft.js';

export default defineConfig(({command,mode})=>{
 const plugins=[tailwindcss()];
 if(command==='serve'){
  const env={...loadEnv(mode,process.cwd(),['VITE_SUPABASE_','ANTHROPIC_']),...process.env};
  return {
   plugins:[...plugins,{
    name:'lead-draft-api',
    configureServer(server){
     server.middlewares.use('/api/lead-draft',async(req,res)=>{
      try{
       const method=req.method||'GET';
       const headers=new Headers();
       for(const [name,value] of Object.entries(req.headers)){
        if(typeof value==='string')headers.set(name,value);
        else if(Array.isArray(value))value.forEach(item=>headers.append(name,item));
       }
       const options={method,headers,...(method==='POST'?{body:Readable.toWeb(req),duplex:'half' as const}:{})};
       const response=await handleLeadDraft(new Request('http://localhost/api/lead-draft',options),env);
       res.writeHead(response.status,Object.fromEntries(response.headers));
       res.end(await response.text());
      }catch{
       res.writeHead(500,{'Content-Type':'application/json'});
       res.end(JSON.stringify({error:'Could not reach the local lead draft service.'}));
      }
     });
    },
   }],
   build:{target:'es2022'},
  };
 }
 return {plugins,build:{target:'es2022'}};
});
