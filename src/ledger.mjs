import { mkdir, readFile, writeFile, open, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
export class Journal {
  constructor(dir='state') { this.dir=dir; this.file=join(dir,'purchase.json'); }
  async read() { try { return JSON.parse(await readFile(this.file,'utf8')); } catch(e) { if(e.code==='ENOENT') return null; throw e; } }
  async reserve(record) {
    await mkdir(this.dir,{recursive:true,mode:0o700});
    let handle;
    try { handle=await open(this.file,'wx',0o600); }
    catch(e) { if(e.code==='EEXIST') throw new Error('Purchase already reserved. No new signature or retry; reconcile previous attempt first.'); throw e; }
    try { await handle.writeFile(JSON.stringify(record,null,2)); await handle.sync(); } finally { await handle.close(); }
  }
  async update(record) {
    const tmp=join(this.dir,'.journal-'+randomUUID());
    await writeFile(tmp,JSON.stringify(record,null,2),{mode:0o600,flag:'wx'});
    await rename(tmp,this.file);
  }
}
