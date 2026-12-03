import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

test("supervisor e worker executam parada, nova instância, verificação e ativação por IPC", () => {
  const work = resolve("work");
  mkdirSync(work, { recursive: true });
  const home = mkdtempSync(join(work, "service-ipc-"));
  const id = "12345678-1234-4234-8234-123456789abc";
  try {
    mkdirSync(join(home, "scripts"));
    mkdirSync(join(home, "dist"));
    const target = join(home, "work/updates/releases", id);
    mkdirSync(join(target, "dist"), { recursive: true });
    for (const file of [
      "nimbo-service.mjs",
      "update-state.mjs",
      "update-worker.mjs",
    ])
      copyFileSync(resolve("scripts", file), join(home, "scripts", file));
    writeFileSync(
      join(home, "package.json"),
      JSON.stringify({ name: "nimbo", version: "1.0.0", type: "module" }),
    );
    writeFileSync(
      join(target, "package.json"),
      JSON.stringify({ name: "nimbo", version: "2.0.0", type: "module" }),
    );
    // Substitui somente o executor da fixture; usa o supervisor e o protocolo do worker reais.
    writeFileSync(
      join(home, "scripts/update-engine.mjs"),
      `
      import { inside, readJob, saveJob, pointTo, releaseLock } from './update-state.mjs';
      export async function executeUpdate(home,id,lifecycle) {
        const state=readJob(home,id);
        await lifecycle.stop();
        pointTo(home,id);
        await lifecycle.start(inside(home,'work/updates/releases',id),true);
        await lifecycle.verify();
        state.committed=true; saveJob(home,state);
        await lifecycle.activate();
        state.phase='COMPLETE'; state.message='IPC concluído'; saveJob(home,state); releaseLock(home,id);
      }
    `,
    );
    const application = `
      import { createServer } from 'node:http';
      import { appendFileSync } from 'node:fs';
      import { inside, jobDirectory, lockPath, saveJob, writeJson } from ${JSON.stringify(pathToFileURL(join(home, "scripts/update-state.mjs")).href)};
      const home=process.env.NIMBO_HOME, version=process.env.NIMBO_RELEASE_TAG;
      const server=createServer((req,res)=> { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({status:'ok',application:'Nimbo',version})); });
      server.listen(0,'127.0.0.1',()=> {
        const port=server.address().port;
        process.send({type:'NIMBO_READY',port,address:'127.0.0.1',origin:'http://localhost:'+port,version});
        if(process.env.NIMBO_PROBE!=='1') {
          const id='${id}';
          saveJob(home,{id,phase:'QUEUED',release:{id:1,tag:'v2.0.0'},startedAt:new Date().toISOString(),events:[]});
          writeJson(lockPath(home),{id});
          process.send({type:'NIMBO_UPDATE',id});
        }
      });
      process.on('message',message=> {
        if(message.type==='NIMBO_STOP') server.close(()=>{appendFileSync(inside(home,'events.txt'),'stop\\n');process.send({type:'NIMBO_STOPPED'},()=>process.disconnect());});
        if(message.type==='NIMBO_ACTIVATE') {appendFileSync(inside(home,'events.txt'),'activate '+version+'\\n');process.send({type:'NIMBO_ACTIVE'});setTimeout(()=>server.close(()=>process.disconnect()),1000);}
      });
    `;
    writeFileSync(join(home, "dist/index.js"), application);
    writeFileSync(join(target, "dist/index.js"), application);
    execFileSync(process.execPath, [join(home, "scripts/nimbo-service.mjs")], {
      cwd: home,
      env: { ...process.env, DATABASE_URL: "file:./data/nimbo.db" },
      stdio: "pipe",
      timeout: 20000,
    });
    const state = JSON.parse(
      readFileSync(join(home, "work/updates/jobs", id, "status.json"), "utf8"),
    );
    const pids = JSON.parse(
      readFileSync(
        join(home, "work/updates/jobs", id, "processes.json"),
        "utf8",
      ),
    );
    assert.equal(state.phase, "COMPLETE");
    assert.equal(state.committed, true);
    assert.ok(pids.length >= 4);
    assert.equal(
      readFileSync(join(home, "events.txt"), "utf8"),
      "stop\nactivate v2.0.0\n",
    );
  } finally {
    assert.ok(home.startsWith(work + sep));
    rmSync(home, { recursive: true, force: true });
  }
});
