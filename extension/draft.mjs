// Only fixed codes leave the editor. Do not display arbitrary page values or
// turn a missing reason in an older journal into a diagnosis about sign-in.
export const draftMessages = {
  readOnly: [
    'Редактор не подтвердил доступ к записи. Обновите вкладку черновика и снова нажмите значок Pereplet.',
    'The editor did not confirm write access. Refresh the draft tab and click Pereplet again.',
  ],
  draftArticle: [
    'Открыта страница просмотра. Перейдите к редактированию черновика и нажмите значок Pereplet.',
    'This is the project viewer. Open a draft in the editor and click Pereplet.',
  ],
  draftPublished: [
    'Проект уже опубликован. Для переноса откройте неопубликованный черновик.',
    'This project is already published. Open an unpublished draft for the transfer.',
  ],
  draftLink: [
    'Проект уже доступен по ссылке. Для переноса откройте неопубликованный черновик.',
    'This project is already accessible by link. Open an unpublished draft for the transfer.',
  ],
  draftStatus: [
    'Pereplet не распознал статус работы. Проверьте, что она сохранена в черновиках HSE Design.',
    'Pereplet could not identify the project status. Check that the project is saved in your HSE Design drafts.',
  ],
  draftRestricted: [
    'Доступ к работе ограничен. Выберите проект без оплаты и защиты содержимого.',
    'Select a project without payment or content protection.',
  ],
  draftBilingual: [
    'В проекте две языковые версии. Выберите черновик на одном языке.',
    'This project has two language versions. Choose a single-language draft.',
  ],
  draftBook: [
    'Открыта книга. Для переноса создайте обычный проект в профиле HSE Design.',
    'This is a book. Create a regular project from your HSE Design profile.',
  ],
  draftSlides: [
    'Открыт слайдовый формат. Для переноса выберите обычный лонгрид с отдельной обложкой.',
    'This project uses a slide layout. Choose a regular longread with a separate cover.',
  ],
  draftView: [
    'Pereplet не поддерживает этот макет. Выберите обычный лонгрид в профиле HSE Design.',
    'Pereplet does not support this layout. Choose a regular longread in your HSE Design profile.',
  ],
  draftCourse: [
    'Проект связан с курсом. Для переноса создайте отдельный проект в профиле HSE Design.',
    'This project is linked to a course. Create a separate project from your HSE Design profile.',
  ],
  draftTeam: [
    'Pereplet не смог отличить проект команды от курса. Дождитесь загрузки панели блоков и повторите проверку.',
    'Pereplet could not tell a team project from a course. Wait for the block panel to load and try again.',
  ],
  draftShared: [
    'У проекта есть соавторы. Перенесите работу в личный черновик. Соавторов можно добавить позже.',
    'This project has co-authors. Transfer to a personal draft and add co-authors afterwards.',
  ],
  draftLocked: [
    'Редактор не разрешает добавлять блоки. Проверьте, доступна ли кнопка добавления в этом черновике.',
    'The editor has disabled new blocks. Check whether you can add a block to this draft.',
  ],
  draftProfile: [
    'Pereplet не видит активный профиль HSE Design. Сохраните черновик, обновите его вкладку и снова нажмите значок Pereplet.',
    'Pereplet could not identify the active HSE Design profile. Save the draft, refresh its tab and click Pereplet again.',
  ],
  draftStorage: [
    'Браузер закрыл доступ к данным HSE Design. Разрешите сайту хранить данные и обновите вкладку редактора.',
    'The browser blocked access to HSE Design site data. Allow site storage and refresh the editor tab.',
  ],
  draftAccount: [
    'Вкладка редактора и браузер указывают на разные профили. Обновите вкладку и проверьте, какой профиль выбран.',
    'The editor and browser show different profiles. Refresh the editor tab and check the active profile.',
  ],
  draftOwner: [
    'Автор черновика и активный профиль не совпадают. Откройте черновик в профиле автора.',
    'The active profile does not match the draft author. Open the draft with the author’s profile.',
  ],
  draftMetadata: [
    'Не удалось однозначно определить настройки черновика. Сохраните работу и обновите вкладку редактора.',
    'The draft settings are unclear. Save the project and refresh the editor tab.',
  ],
}

export function readOnlyReason(snapshot) {
  const key = snapshot?.readOnlyReason
  return typeof key === 'string' && Object.hasOwn(draftMessages, key) ? key : 'readOnly'
}
