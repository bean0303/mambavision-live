import {readFileSync as read,writeFileSync as write} from 'node:fs';
import {createCipheriv,randomBytes} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const [dir,thumbs]=process.argv.slice(2);
const key=Buffer.from(process.env.MV_DECK_KEY || '', 'base64');
assert.equal(key.length,32);
const source=p=>read(join(dir,p),'utf8');
const code=p=>read(p,'utf8');
const offline=source('build/offline.js');
const editor=source('public/js/note-editor.js').replace('export function','function')
  .replace('if (id === request) { notes = data;', 'if (id === request) { window.notesSynced?.(true); notes = data;')
  .replace('/* A failed refresh leaves the last good copy available. */','window.notesSynced?.(false);');
const js=[code('session.js'),editor,code('online.js')].join('\n');
let html=source('MambaVision_离线演讲版.html');
assert.ok(html.includes(offline));
assert.ok(!js.includes('</script'));
html=html.replace(offline,()=>js).replace('</head>',()=>'<style>'+code('online.css')+'</style>\n</head>')
  .replace('<script type="module">','<script nonce="__NONCE__" type="module">');
assert.ok(html.includes('__NONCE__'));
if(thumbs && !thumbs.startsWith('--')){
  for(const img of ['image1.png','image2.png']){
    const before=read(join(dir,'public/media',img)).toString('base64');
    assert.ok(html.includes(before));
    html=html.replace(before,read(join(thumbs,img)).toString('base64'));
  }
}
const iv=randomBytes(12);
const cipher=createCipheriv('aes-256-gcm',key,iv);
const sealed=Buffer.concat([iv,cipher.update(gzipSync(html,{level:9})),cipher.final(),cipher.getAuthTag()]);
write('sealed.ts','export default "'+sealed.toString('base64')+'";\n');
console.log('Encrypted bytes',sealed.length);
process.exit(0);
