// Local Rspack model from hsedesign-agents. It cannot access the network.
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {inEditor} from '../extension/editor.mjs'
import {transfer} from '../extension/flow.mjs'
import {parse} from '../extension/model.mjs'
const read = name=>readFileSync(new URL('../examples/'+name,import.meta.url))
const doc=parse(read('project.hse.json').toString())
const asset=async name=>({name,mime:'image/png',base64:read(name).toString('base64')})
export {id,lgid,addr}
const id='a'.repeat(32), lgid='b'.repeat(32)
const addr='https://hsedesign.ru'
const endpoints={gateway:'https://api.mediiia.ru',geograffee:'https://api.mediiia.ru/geograffee',longread:'https://api.mediiia.ru/longreads',uploader:'https://uploader.mediiia.ru'}

export function fixture(opts={}){
  const project={projectId:id, longreadId:lgid, status:0, projectType:'container',
    authorId:'author-demo',creatorId:'author-demo', coAuthorIds:[],
    title:[{lang:'Ru',name:'Тест'}], ...opts.project}
  const rows=[],uploads=[],log=[],keys=[]
  let serial=0
  const location={origin:addr,pathname:'/edit/'+id}
  function response(json,status=200){return {ok:status===200,status,json:async()=>structuredClone(json)}}
  const ProjectAPI={Get({idProject}){assert.equal(idProject,id);log.push('project');return response(project,opts.projectStatus)}}
  const API={request(){
    const query={},headers={}
    let gateway=false,route,post
    return {
      endpoint(e){gateway=e===endpoints.gateway;if(!gateway)assert.equal(e,endpoints.longread);return this},
      url(s){if(gateway)assert.match(s,/^metaverse\/api\/Model\/(?:AddPackage|SetPreview)$/);else assert.equal(s,'api/post/GetMany');route=s;return this},
      addQuery(k,v){query[k]=v;return this},
      headers(o){Object.assign(headers,o);return this},
      get(){return this},
      post(){assert.ok(gateway);return this},
      body(data){assert.ok(gateway);post=structuredClone(data);return this},
      send(){
        if(gateway){
          assert.ok(opts.gateway)
          log.push(route)
          return response({},opts.gateway(route,post,rows) || 200)
        }
        assert.deepEqual(query,{idUser:'2',idLongread:lgid})
        assert.equal(headers.Sign,project.longreadSign)
        log.push('read')
        return response(rows,opts.readStatus)
      }
    }
  }}
  function add(row,ids,done,fail){
    log.push('add')
    if(opts.failure) return fail(new Error('private-detail'))
    assert.equal(row.position,rows.length)
    assert.equal(row.longreadId,lgid)
    assert.equal(row.userId,'author-demo')
    delete row.userId
    const saved={...row,postId:'p'+serial++,attachments:ids.map(i=>({postAttachmentId:'a'+i,fileContainerId:i}))}
    opts.mutate?.(saved)
    rows.push(saved)
    done({postId:saved.postId})
  }
  const api={
    addLongReadPost(b,done,fail){
      assert.equal(b.additionalInfo[0].value,id)
      opts.nativePost?.(structuredClone(b))
      add({longreadId:b.lgid,userId:b.id,position:b.num,style:b.style,color:b.color,text:b.text,
        caption:b.style==='image'||b.style==='projects'?b.imgCaption:b.caption,anchorText:b.anchorText,
        additionalInfo:b.additionalInfo,cardIds:b.cardIds,projectIds:b.projectIds,linkText:b.linkText},
        b.imageid?[b.imageid]:(b.attachmentsData||[]).map(t=>t.id),done,fail)
    },
    addManyLongReadPost(files,userId,longreadId,firstLetter,title,text,color,position,c,p,style,caption,titlePosition,anchorText,rating,done,fail,ribbon,extra){
      assert.equal(extra[0].value,id)
      assert.equal(ribbon,false)
      add({longreadId,userId,position,style,color,text,caption,anchorText},files.map(f=>f.id),done,fail)
    }
  }
  const BRGUploader={create(host,done){
    assert.equal(host().tag,'div')
    const events={}
    return {uppy:{on(k,cb){events[k]=cb},close(){log.push('close')}},
      upload(f){assert.ok(f instanceof File);assert.ok((opts.mimeTypes||['image/png']).includes(f.type))
        opts.onUpload?.(f)
        uploads.push(f.name)
        if(opts.uploadError) return events['upload-error']()
        done('file'+uploads.length)
      }}
  }}
  // Rspack exposes factories in load.m. Inspect source without running them.
  const [apiId,blocksId,uploadId]=opts.ids || [99655,89438,97862]
  const modules={
    [apiId]:{API,ProjectAPI,UploadFileAPI:opts.UploadFileAPI,ProjectUtils:opts.ProjectUtils,Endpoints:{...endpoints,...opts.hosts}},
    [blocksId]:{A:()=>({...api,...opts.methods})},
    [uploadId]:{BRGUploader}
  }
  const loaded=[]
  function load(n){loaded.push(Number(n));return modules[n]}
  load.m={
    [apiId](e){e.ProjectAPI='/api/project/Get';e.Endpoints=['/longreads','/geograffee']},
    [blocksId](){return {addLongReadPost:'api/post/Add',addManyLongReadPost:'api/post/AddMany',get:'api/post/GetMany'}},
    [uploadId](e){e.BRGUploader={uploadURL:'/upload/'}},
    7(){return ['addLongReadPost','addManyLongReadPost','api/post/Add']},
    8(){return ['/longreads','/geograffee','/api/project/Get']},
    9(){return ['BRGUploader','/upload/']}
  }
  if(opts.changes)load.m[blocksId]=function(){return {
    addLongReadPost:'api/post/Add',addManyLongReadPost:'api/post/AddMany',get:'api/post/GetMany',
    updateLongReadPost:'api/post/Update',deleteLongReadPost:'api/post/Delete',
    incrementLongReadPosition:'/api/post/IncrementPosition'
  }}
  if(opts.unknown)delete load.m[blocksId]
  if(opts.duplicate)load.m[123]=load.m[blocksId]
  if(opts.noExport)modules[blocksId]={}
  const chunks=[]
  chunks.push=entry=>{entry[2](load);return Array.prototype.push.call(chunks,entry)}
  // Mirror the isolated function serialization used by scripting.executeScript.
  const call=vm.runInNewContext('('+inEditor.toString()+')',{
    location, crypto, atob, btoa, TextEncoder, File, Blob, URL, setTimeout:opts.setTimeout||setTimeout, clearTimeout, AbortSignal, fetch:opts.fetch,
    innerWidth:opts.width||980,innerHeight:900,devicePixelRatio:opts.pixelRatio||2,createImageBitmap:opts.createImageBitmap,
    localStorage:opts.storage??{getItem(k){keys.push(k);assert.equal(k,'userId');return 'author-demo'}},
    document:{activeElement:opts.activeElement,
      querySelector:q=>q==='#lg-presentation-portal'?opts.portal:q==='#root .project-edit-longread'&&!opts.noEditor,
      querySelectorAll:q=>q==='input[type=file]'?(opts.inputs||[]):q==='#anchor-navigation-portal'?(opts.anchors||[]):q==='#root .project-edit-longread img'?(opts.images||[]):[],createElement:tag=>({tag})},
    webpackChunkburgundy_geography_desktop:chunks
  })
  const send=async job=>structuredClone(await call({...job,project:id}))
  const inspect=()=>send({op:'inspect'})
  const run=async (plan=doc,params={})=>transfer({plan,send,readAsset:asset,initial:await inspect(),
    progress:()=>{},stop:()=>false,...params})
  return {run,inspect,send,log,rows,keys,uploads,project,location,chunks,loaded}
}
