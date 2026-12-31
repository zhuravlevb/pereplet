import {normalize, check} from './model.mjs'
import {imagePost, nativeBlock} from './post.mjs'
import {fileBytes, hash} from './bytes.mjs'

export async function transfer({plan,send,readAsset,progress,initial,stop}) {
  const clean = normalize(plan)
  check(initial?.ok && initial.count === 0 && initial.stamp, 'Сначала проверьте пустой черновик.')
  let state = initial
  async function call(op, arg = {}) {
    const reply = await send({op,stamp:state.stamp,count:state.count,...arg})
    check(reply?.ok, reply?.error || 'Нет подтверждения от редактора.')
    return reply
  }
  for (const [i,b] of clean.blocks.entries()) {
    check(!stop(), 'Остановлено по вашей просьбе.')
    const ids=[], media=[]
    for (const name of (b.files||[])) {
      progress(i, 'Загружаю ' + name)
      const file = await readAsset(name)
      if(imagePost(b.type)) media.push(await hash(fileBytes(file)))
      const r=await call('upload',{file})
      check(r.fileId, 'Редактор не вернул идентификатор файла.')
      ids.push(r.fileId)
    }
    const block=nativeBlock(media.length ? {...b,media} : b,ids)
    progress(i, 'Сохраняю блок '+(i+1))
    state=await call('append',{block})
    check(state.count===i+1 && state.stamp, 'Редактор подтвердил неожиданное число блоков.')
    progress(i+1, 'Проверено '+(i+1)+' из '+clean.blocks.length)
  }
  const last=await call('verify',clean.blocks.some(b=>imagePost(b.type))?{previews:true}:{})
  check(last.count===clean.blocks.length && last.stamp===state.stamp,'Итоговая проверка не совпала с планом.')
  return last.count
}
