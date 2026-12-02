import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';

const build=resolve(process.argv[2]||'dist-demo');
const output=resolve(process.argv[3]||'Lead-Tracker.html');
let html=readFileSync(resolve(build,'index.html'),'utf8');
let scriptCount=0;
let styleCount=0;
html=html.replace(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/g,(_,url)=>{
 const script=readFileSync(resolve(build,url.replace(/^\//,'')),'utf8');
 scriptCount++;
 return '<script type="module">'+script.replace(/<\/script/gi,'<\\/script')+'</script>';
});
html=html.replace(/<link\b[^>]*>/g,tag=>{
 const rel=tag.match(/\brel="([^"]+)"/)?.[1];
 const url=tag.match(/\bhref="([^"]+)"/)?.[1];
 if(rel==='preconnect')return '';
 if(rel!=='stylesheet'||!url)return tag;
 if(/^https?:/.test(url))return '';
 styleCount++;
 const css=readFileSync(resolve(build,url.replace(/^\//,'')),'utf8');
 return '<style>'+css.replace(/<\/style/gi,'<\\/style')+'</style>';
});
html=html.replace('</head>','<link rel="icon" href="data:,"></head>');
if(scriptCount!==1||styleCount!==1)throw Error('Expected a single script and stylesheet in the demo build.');
writeFileSync(output,html);
