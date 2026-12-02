import {createClient} from '@supabase/supabase-js';

const url=import.meta.env?.VITE_SUPABASE_URL;
const key=import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY;
const explicitDemo=import.meta.env?.VITE_LEADDESK_MODE==='demo';
export const supabase=!explicitDemo&&url&&key?createClient(url,key,{auth:{detectSessionInUrl:false}}):null;
export const demoMode=explicitDemo||!supabase&&Boolean(import.meta.env?.DEV)&&!url&&!key;
export const sharedMode=Boolean(supabase);
