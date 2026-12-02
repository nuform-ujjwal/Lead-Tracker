import {supabase} from './supabaseClient';
export type LeadAttachment={name:string;path:string};

export async function uploadAttachments(lead:string,files:File[]):Promise<(LeadAttachment|string)[]>{
 const client=supabase;
 if(!client)return files.map(file=>file.name);
 if(files.some(f=>f.size>10*1024*1024))throw new Error('Choose attachments of 10 MB or less.');
 const bucket=client.storage.from('leaddesk-attachments');
 const items:LeadAttachment[]=[];
 for(const file of files){
  const filename=file.name.replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,180)||'attachment';
  const path=lead+'/'+crypto.randomUUID()+'/'+filename;
  const {error}=await bucket.upload(path,file,{contentType:'application/octet-stream',upsert:false});
  if(error)throw new Error('Could not upload '+file.name+'. Check your permissions and connection.');
  items.push({name:file.name,path});
 }
 return items;
}
export async function downloadAttachment(attachment:LeadAttachment){
 if(!supabase)return;
 const {data,error}=await supabase.storage.from('leaddesk-attachments').download(attachment.path);
 if(error)throw error;
 const href=URL.createObjectURL(data),link=document.createElement('a');
 link.href=href;
 link.download=attachment.name;
 link.click();
 setTimeout(()=>URL.revokeObjectURL(href),1000);
}
