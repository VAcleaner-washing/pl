import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {verifyProductionRelease,productionSourceTreeDigest} from './verify-admin-production-release.mjs';
import {spawnSync} from 'node:child_process';

const reviewedReceipt=JSON.parse(fs.readFileSync('config/admin-production-release.json','utf8'));
const release=JSON.parse(fs.readFileSync('release.json','utf8'));
const candidate=path.resolve('release-candidate-test-results/dist');
const temporary=path.resolve('production-promotion-test-results');
// Synthetic receipt is only a test fixture; never written to release config.
const files=[];
function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())walk(p);else if(e.isFile())files.push(path.relative(candidate,p).replaceAll('\\','/'));else throw Error('Unexpected candidate entry');}}
walk(candidate);
const hash=crypto.createHash('sha256');
for(const f of files.sort())hash.update(f).update('\0').update(fs.readFileSync(path.join(candidate,f))).update('\0');
const receipt={...reviewedReceipt,version:release.version,build:release.build,artifactFiles:files.length,artifactTreeSha256:hash.digest('hex')};
const checks=[];
function check(name,action){action();checks.push(name);console.log('PASS '+name)}
fs.rmSync(temporary,{recursive:true,force:true});
fs.mkdirSync(temporary,{recursive:true});
try{
  check('the built production artifact matches the synthetic test receipt',()=>assert.equal(verifyProductionRelease(candidate,receipt,release).artifactTreeSha256,receipt.artifactTreeSha256));
  const candidateCommit='1'.repeat(40),candidateTree='2'.repeat(40);
  const actualSourceTreeSha256=productionSourceTreeDigest(process.cwd());
  const approvalOptions={requireApproval:true,actualSourceTreeSha256};
  const review={verdict:'APPROVE',codeVerdict:'APPROVE',visualVerdict:'APPROVE',reviewedCandidateCommit:candidateCommit,reviewedCandidateTree:candidateTree,reviewedSourceTreeSha256:actualSourceTreeSha256};
  const approved={...receipt,reviewedCandidateCommit:candidateCommit,reviewedCandidateTree:candidateTree,reviewedSourceTreeSha256:actualSourceTreeSha256,artifactEvidence:{independentSourceReview:review}};
  check('unapproved candidate receipt can be tested on PR but cannot deploy on main',()=>{
    const pending={...approved,artifactEvidence:{independentSourceReview:{...review,verdict:'PENDING'}}};
    assert.equal(verifyProductionRelease(candidate,pending,release).artifactTreeSha256,receipt.artifactTreeSha256);
    assert.throws(()=>verifyProductionRelease(candidate,pending,release,approvalOptions),/independent CODE and VISUAL APPROVE/);
  });
  check('main requires both independent code and visual approval',()=>{
    for(const field of ['codeVerdict','visualVerdict','verdict','reviewedCandidateCommit','reviewedCandidateTree']){
      assert.throws(()=>verifyProductionRelease(candidate,{...approved,artifactEvidence:{independentSourceReview:{...review,[field]:null}}},release,approvalOptions),/independent CODE and VISUAL APPROVE/);
    }
    assert.equal(verifyProductionRelease(candidate,approved,release,approvalOptions).artifactTreeSha256,receipt.artifactTreeSha256);
  });
  check('main rejects matched APPROVE fields from a different actual source tree',()=>{
    assert.throws(()=>verifyProductionRelease(candidate,approved,release,{requireApproval:true,actualSourceTreeSha256:'3'.repeat(64)}),/does not match checked-out production source tree/);
    assert.throws(()=>verifyProductionRelease(candidate,approved,release,{requireApproval:true}),/does not match checked-out production source tree/);
  });
  check('receipt-only commit preserves source attestation; a backend-only edit changes it',()=>{
    const fixture=path.join(temporary,'git-source-fixture');fs.mkdirSync(path.join(fixture,'config'),{recursive:true});
    const git=(...args)=>{const p=spawnSync('git',args,{cwd:fixture,encoding:'utf8'});assert.equal(p.status,0,p.stderr);return p.stdout.trim()};
    git('init','-q');git('config','user.email','fixture@invalid');git('config','user.name','fixture');
    fs.writeFileSync(path.join(fixture,'config/admin-production-release.json'),'PENDING');
    fs.writeFileSync(path.join(fixture,'backend.sql'),'select 1;');
    git('add','.');git('commit','-qm','first');
    const before=productionSourceTreeDigest(fixture);
    fs.writeFileSync(path.join(fixture,'config/admin-production-release.json'),'APPROVE');
    git('add','.');git('commit','-qm','receipt-only');
    assert.equal(productionSourceTreeDigest(fixture),before);
    fs.writeFileSync(path.join(fixture,'backend.sql'),'select 2;');
    git('add','.');git('commit','-qm','backend-only');
    assert.notEqual(productionSourceTreeDigest(fixture),before);
  });
  check('a different receipt digest is rejected',()=>assert.throws(()=>verifyProductionRelease(candidate,{...receipt,artifactTreeSha256:'0'.repeat(64)},release),/differs from the reviewed/));
  check('an unreviewed release version is rejected',()=>assert.throws(()=>verifyProductionRelease(candidate,receipt,{...release,build:release.build+1}),/reviewed again/));
  check('the canonical shell cannot silently replace the promoted artifact',()=>assert.throws(()=>verifyProductionRelease(path.resolve('dist'),receipt,release),/differs from the reviewed/));
  const modified=path.join(temporary,'modified');
  fs.cpSync(candidate,modified,{recursive:true});
  const asset=path.join(modified,'assets/admin-operations-ui.js'),original=fs.readFileSync(asset);
  fs.appendFileSync(asset,'\n/* unexpected change */\n');
  check('a changed operational asset is rejected',()=>assert.throws(()=>verifyProductionRelease(modified,receipt,release),/differs from the reviewed/));
  fs.writeFileSync(asset,original);
  fs.writeFileSync(path.join(modified,'unexpected.json'),'{}');
  check('an additional deployed file is rejected',()=>assert.throws(()=>verifyProductionRelease(modified,receipt,release),/differs from the reviewed/));
  fs.rmSync(path.join(modified,'unexpected.json'));
  fs.symlinkSync('release.json',path.join(modified,'release-link.json'));
  check('a symbolic link is rejected before hashing',()=>assert.throws(()=>verifyProductionRelease(modified,receipt,release),/symbolic links/));
  fs.rmSync(path.join(modified,'release-link.json'));
  fs.writeFileSync(path.join(modified,'release.json'),JSON.stringify({...release,build:release.build+1}));
  check('an artifact with mismatched release metadata is rejected',()=>assert.throws(()=>verifyProductionRelease(modified,receipt,release),/does not match/));
  console.log(JSON.stringify({passed:checks.length,failed:0}));
}finally{fs.rmSync(temporary,{recursive:true,force:true})}
