import {readFile} from 'node:fs/promises'
// Offline integration tests. No browser profile, credentials or live API.
import test from 'node:test'
import assert from 'node:assert/strict'
import {parse, normalize, summary, measure} from '../extension/model.mjs'
import {createHash} from 'node:crypto'

const root=new URL('../',import.meta.url)
const file=name=>readFile(new URL(name,root),'utf8')
const doc=parse(await file('examples/project.hse.json'))
const first=parse(await file('examples/first.hse.json'))
export const asset=async name=>({name,mime:'image/png',base64:(await readFile(new URL('examples/'+name,root))).toString('base64')})
import {fixture,id,lgid,addr} from './fixture.mjs'
test('Принимает только собственные поля и плоские имена',()=>{
  for (const n of ['../test.jpg','https://files/a.png','a\\b.jpg','.hidden.JPG','x.svg','C:foo.png','file.png?x=1'])
    assert.throws(()=>normalize({...first,blocks:[{type:'image',files:[n]}]}))
  for (const b of [{type:'constructor'}, {type:'text',text:'<img>'}, {type:'text',text:' '},
    {type:'text',text:'x',callback:'evil'}, {type:'pair',files:['a.png']}, {type:'heading',text:'1',color:null},
    {type:'heading',text:'x'.repeat(801)}, {type:'slider',files:Array(16).fill('x.png')}])
    assert.throws(()=>normalize({...first,blocks:[b]}))
  assert.throws(()=>parse('{"__proto__":{}}'))
  assert.throws(()=>normalize({...first, publish:true}))
  assert.throws(()=>normalize({...first,blocks:['Test','test '].map(anchor=>({type:'text',text:'a',anchor}))}))
  assert.throws(()=>measure('x.png',new Uint8Array(100)))
})
test('Проверка читает только проект и список блоков, подпись не выходит из страницы',async()=>{
  const f=fixture({project:{longreadSign:'native-demo-sign'}})
  const r=await f.inspect()
  assert.equal(r.ok,true)
  assert.deepEqual(Object.keys(r).sort(),['count','ok','stamp','title'])
  assert.ok(!JSON.stringify(r).includes('native-demo-sign'))
  assert.deepEqual(f.log,['project','read'])
  assert.deepEqual(f.keys,[])
  assert.equal(f.chunks.length,0)
})
test('Сборки с разными номерами модулей проходят проверку без вызова посторонних модулей',async()=>{
  for(const ids of [[99655,35559,97862],[99655,89438,97862],[321,654,987]]){
    const f=fixture({ids})
    assert.equal((await f.inspect()).ok,true)
    assert.deepEqual(f.loaded,ids)
    assert.deepEqual(f.log,['project','read'])
    assert.equal(await f.run(),6)
  }
})
test('При пропаже, дублировании или несовместимости модулей запросы не уходят',async()=>{
  for(const [opts,code] of [
    [{unknown:true},'BLOCKS'],
    [{duplicate:true},'BLOCKS-AMBIGUOUS'],
    [{noExport:true},'BLOCKS-EXPORT'],
    [{methods:{addLongReadPost(){}}},'BLOCKS-SIGNATURE'],
    [{methods:{addManyLongReadPost:{length:19}}},'BLOCKS-SIGNATURE'],
    [{hosts:{longread:'https://example.com/longreads'}},'ENDPOINTS']
  ]){
    const f=fixture(opts)
    const result=await f.inspect()
    assert.equal(result.ok,false)
    assert.ok(result.error.includes('[HSE-'+code+']'),result.error)
    if(opts.unknown || opts.duplicate)assert.deepEqual(f.loaded,[])
    assert.deepEqual(f.log,[])
    assert.deepEqual(f.keys,[])
    assert.deepEqual(f.uploads,[])
    assert.equal(f.chunks.length,0)
  }
})
test('Сохраняет шесть блоков и порядок кадров, затем запрещает повтор',async()=>{
  const f=fixture()
  assert.equal(await f.run(),6)
  assert.deepEqual(f.rows.map(r=>r.style),['image','normal','colored','slider','normal','two_pictures'])
  assert.deepEqual(f.uploads,['field.png','books.png','talks.png','print.png','books.png','print.png'])
  assert.deepEqual(f.rows[3].attachments.map(a=>a.fileContainerId),['file2','file3','file4'])
  assert.equal(f.rows[2].color,'#fff05b')
  assert.equal(f.rows[2].anchorText,'Указатели')
  assert.equal(f.rows[5].caption,doc.blocks[5].caption)
  assert.equal(f.log.filter(v=>v==='close').length,6)
  assert.equal(f.log.filter(v=>v==='add').length,6)
  assert.match((await f.inspect()).error,/уже есть блоки/)
  assert.equal(f.rows.length,6)
})
test('Закрывает импорт для других типов проектов и при несовместимой сборке',async()=>{
  for(const project of [{status:1},{status:10},{isPaidContent:true},{isProtected:true},{isBilingual:true},
    {isBook:true},{contexts:['lmsproject']},{teams:[{moderationType:3}]},{projectType:'horizontal'},
    {coAuthorIds:['other']},{longreadId:''},{projectId:lgid}]){
    const f=fixture({project});assert.equal((await f.inspect()).ok,false);assert.equal(f.log.includes('add'),false)
  }
  for(const opts of [{unknown:true},{noEditor:true},{projectStatus:403},{readStatus:401}]){
    const f=fixture(opts);assert.equal((await f.inspect()).ok,false)
  }
})
test('Смена страницы и произвольная команда блокируются до сетевого обращения',async()=>{
  const f=fixture()
  assert.equal((await f.send({op:'publish'})).ok,false)
  f.location.origin='https://example.com'
  assert.equal((await f.inspect()).ok,false)
  f.location.origin=addr;f.location.pathname='/edit/'+lgid
  assert.equal((await f.inspect()).ok,false)
  assert.deepEqual(f.log,[])
})
test('Изменение данных между проверкой и записью останавливает импорт',async()=>{
  const f=fixture()
  const initial=await f.inspect()
  f.project.title[0].name='Другая версия'
  await assert.rejects(f.run(first,{initial}),/изменился/)
  assert.equal(f.rows.length,0)
  const g=fixture()
  await assert.rejects(g.run(doc,{progress(n){if(n===1)g.rows[0].caption='изменено'}}),/изменился/)
  assert.equal(g.rows.length,1)
})
test('Отказ сервера и сбой файла не вызывают слепой повтор',async()=>{
  const f=fixture({failure:true})
  await assert.rejects(f.run(first),/не подтвердил добавление/)
  assert.equal(f.log.filter(v=>v==='add').length,1)
  const g=fixture({uploadError:true})
  await assert.rejects(g.run(),/отклонил файл/)
  assert.equal(g.rows.length,0);assert.equal(g.log.at(-1),'close')
})
test('Другая версия сохранённого текста не считается успехом',async()=>{
  const f=fixture({mutate:r=>{r.text='изменено'}})
  await assert.rejects(f.run(first),/отличается от плана/)
  assert.equal(f.rows.length,1)
})
test('Остановка между блоками сохраняет уже подтверждённый блок',async()=>{
  const f=fixture()
  await assert.rejects(f.run(doc,{stop:()=>f.rows.length>0}),/Остановлено/)
  assert.equal(f.rows.length,1);assert.equal(f.uploads.length,1)
})
test('HTML приходит в normal, крупный заголовок остаётся colored',async()=>{
  const text='<h3>Раздел</h3><b>Ключ</b><br><br><em>Пример</em>'
  const plan={...first,blocks:[{type:'heading',color:'#FFC801',anchor:'Введение',text:'Заголовок'},{type:'text',format:'html',text}]}
  const f=fixture()
  assert.equal(await f.run(plan),2)
  assert.deepEqual(f.rows.map(r=>r.style),['colored','normal'])
  assert.equal(f.rows[1].text,text)
  assert.equal(f.rows[0].color,'#FFC801')
  const g=fixture({mutate:r=>{r.text=r.text.replaceAll('<br>','<br />').replaceAll('<b>','<strong>').replaceAll('</b>','</strong>')}})
  assert.equal(await g.run(plan),2)
  const h=fixture({mutate:r=>{r.text=r.text.replaceAll(/<[^>]*>/g,'')}})
  await assert.rejects(h.run(plan),/отличается от плана/)
})
test('Разметка включается только явно. Теги с атрибутами и неверная вложенность отклоняются',async()=>{
  const rich=text=>({type:'text',format:'html',text})
  for(const s of ['<a href="x">текст</a>','<h3 style="color:red">А</h3>','<img src=x>','<script>1</script>','<b>1</em>','<i>abc','<br>','<b></b>','&lt;img&gt;','<em><h3>А</h3></em>','<h3><b>текст</h3></b>','a'.repeat(2401)]){
    assert.throws(()=>normalize({...first,blocks:[rich(s)]}))
  }
  for(const b of [{type:'text',text:'<b>Заголовок</b>'},{...rich('a'),type:'heading'},{type:'image',files:['x.png'],caption:'<b>текст</b>'}]){
    assert.throws(()=>normalize({...first,blocks:[b]}))
  }
  const f=fixture()
  const {stamp,count}=await f.inspect()
  const r=await f.send({op:'append',stamp,count,block:{style:'normal',format:'html',color:'white',text:'<b onclick="bad()">текст</b>',anchor:'',caption:'',ids:[]}})
  assert.equal(r.ok,false)
  assert.equal(f.rows.length,0)
})
test('Вход импортёра совпадает со снимком a07ed8f до переноса',async()=>{
  const plan=JSON.parse(await file('examples/project.hse.json'))
  const check=createHash('sha256').update(JSON.stringify(normalize(plan)))
  for(const name of new Set(doc.blocks.flatMap(b=>b.files||[]))){
    const bytes=await readFile(new URL('examples/'+name,root))
    assert.equal(measure(name,bytes).mime,'image/png')
    check.update(name).update(bytes)
  }
  assert.equal(check.digest('hex'),'c2dc717018c858a81ca97ec5cd7bb374b8d57d3a26fe9fbbf4d49dd79f4d57e0')
  assert.deepEqual(summary(doc),{count:6, files:4, images:6, anchors:2})
  const f=fixture()
  await f.run()
  assert.deepEqual(f.rows.map(r=>r.text),doc.blocks.map(b=>b.text||''))
  assert.deepEqual(f.rows.map(r=>r.caption),doc.blocks.map(b=>b.caption||''))
  assert.deepEqual(f.uploads,doc.blocks.flatMap(b=>b.files||[]))
})
