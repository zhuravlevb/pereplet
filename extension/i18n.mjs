import { draftMessages } from './draft.mjs'

let locale = 'ru'
export const language = () => locale
export function setLanguage(value) {
  locale =
    value === 'en' || value === 'ru' ? value : navigator.language.toLowerCase().startsWith('ru') ? 'ru' : 'en'
  document.documentElement.lang = locale
}
export const t = (ru, en) => (locale === 'en' ? en : ru)
export const count = (n) =>
  t(
    n +
      ' ' +
      (n % 10 === 1 && n % 100 !== 11
        ? 'блок'
        : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)
          ? 'блока'
          : 'блоков'),
    n + (n === 1 ? ' block' : ' blocks'),
  )
export const date = (time, clock = false) =>
  new Intl.DateTimeFormat(t('ru-RU', 'en-GB'), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(clock ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(time)
export function bytes(size) {
  const n = Number(size) || 0
  const i = n < 1024 ? 0 : n < 1048576 ? 1 : 2
  return (
    (n / 1024 ** i).toLocaleString(locale, { maximumFractionDigits: 1 }) +
    ' ' +
    t(['Б', 'КиБ', 'МиБ'], ['B', 'KiB', 'MiB'])[i]
  )
}
export const blockLabel = (type) =>
  ({
    text: t('Текст', 'Text'),
    medium: t('Средний текст', 'Medium text'),
    heading: t('Заголовок', 'Heading'),
    quote: t('Цитата', 'Quote'),
    image: t('Изображение', 'Image'),
    pair: t('Два изображения', 'Image pair'),
    slider: t('Галерея', 'Gallery'),
    audio: t('Аудио', 'Audio'),
    video: t('Видео', 'Video'),
    projects: t('Проекты', 'Projects'),
    infographic: t('Инфографика', 'Chart'),
    card: t('Карточка', 'Card'),
    products: t('Товары', 'Products'),
    link: t('Ссылка', 'Link'),
    dual_greeting: t('Ссылка с изображением', 'Image link'),
    questionnaire: t('Опрос', 'Survey'),
    socials: t('Соцсети', 'Social links'),
    model: t('3D-модель', '3D model'),
  })[type] || t('Неизвестный блок', 'Unknown block')

export const labels = (key) =>
  ({
    library: t('Библиотека', 'Library'),
    settings: t('Настройки', 'Settings'),
    transfer: t('Перенос', 'Transfer'),
    preview: t('Превью', 'Preview'),
    versions: t('Версии', 'Versions'),
    journal: t('Журнал', 'Activity'),
    theme: t('Тема', 'Theme'),
    dark: t('Тёмная', 'Dark'),
    light: t('Светлая', 'Light'),
    auto: t('Системная', 'System'),
    search: t('Поиск презентаций', 'Search presentations'),
    new: t('Новая презентация', 'New presentation'),
    refresh: t('Обновить', 'Refresh'),
    actions: t('Действия', 'Actions'),
    trash: t('Корзина', 'Trash'),
    delete: t('Удалить', 'Delete'),
    rename: t('Переименовать', 'Rename'),
    duplicate: t('Создать копию', 'Duplicate'),
    import: t('Импорт', 'Import'),
    export: t('Экспорт ZIP', 'Export ZIP'),
    folder: t('Папка презентации', 'Presentation folder'),
    path: t('Скопировать путь', 'Copy path'),
    save: t('Сохранить версию', 'Save version'),
    restore: t('Восстановить', 'Restore'),
    undo: t('Вернуть из корзины', 'Restore from trash'),
    siteColor: t('Проверяем цвет фона', 'Checking the background color'),
    siteCover: t('Проверяем обложку', 'Checking the cover'),
    appearanceSaved: t('Оформление сохранено', 'Appearance saved'),
    appearance: t('Оформление', 'Appearance'),
    cover: t('Обложка', 'Cover'),
    background: t('Фон презентации', 'Page color'),
    change: t('Изменить', 'Edit'),
    close: t('Закрыть', 'Close'),
    cancel: t('Отмена', 'Cancel'),
    title: t('Название', 'Title'),
    ok: t('Готово', 'Done'),
    back: t('Назад', 'Back'),
    model: t('Локальная модель', 'Local model'),
    draft: t('Черновик', 'Draft'),
    open: t('Открыть', 'Open'),
    push: t('Создать черновик', 'Create draft'),
    pull: t('Импортировать в Pereplet', 'Import into Pereplet'),
    sync: t('Сверить изменения', 'Compare changes'),
    local: t('В Pereplet', 'In Pereplet'),
    remote: t('В редакторе', 'In editor'),
    start: t('Начинаем перенос', 'Starting transfer'),
    resume: t('Продолжить', 'Resume'),
    sending: t('Сохраняем', 'Saving'),
    uploaded: t('Файл загружен', 'File uploaded'),
    created: t('Черновик создан', 'Draft created'),
    confirmed: t('Блок проверен', 'Block verified'),
    checkingImages: t('Проверяем изображения…', 'Checking images…'),
    checkImages: t('Проверить изображения', 'Check images'),
    reconciled: t('Результат проверен', 'Result verified'),
    saved: t('Версия сохранена', 'Version saved'),
    running: t('Идёт перенос', 'In progress'),
    done: t('Перенос завершён', 'Transfer complete'),
    paused: t('На паузе', 'Paused'),
    stopped: t('Остановлено', 'Stopped'),
    unknown: t('Нужна сверка', 'Needs verification'),
    create: t('Создание черновика', 'Creating draft'),
    upload: t('Загружаем файл', 'Uploading file'),
    append: t('Добавление блока', 'Adding block'),
    replace: t('Замена блока', 'Replacing block'),
    remove: t('Удаление блока', 'Removing block'),
    move: t('Изменение порядка', 'Moving block'),
    added: t('Добавлен', 'Added'),
    removed: t('Удалён', 'Removed'),
    moved: t('Перемещён', 'Moved'),
    edited: t('Изменён', 'Edited'),
    media: t('Замена медиа', 'Media replaced'),
    order: t('Порядок', 'Order'),
    server: t('Локальный сервер', 'Local server'),
    offline: t('Нет связи', 'Offline'),
    online: t('Подключён', 'Connected'),
    off: t('Отключён', 'Off'),
    ready: t('Доступен', 'Available'),
    link: t('Связан с черновиком', 'Linked draft'),
    clean: t('Сохранено', 'Saved'),
    dirty: t('Есть правки', 'Unsaved'),
    empty: t('Без блоков', 'Empty'),
    broken: t('Ошибка чтения', 'Read error'),
    problems: t('Есть замечания', 'Needs attention'),
    demo: t('Открыть пример', 'View sample'),
    stop: t('Остановить', 'Stop'),
    destination: t('Куда сохранить', 'Destination folder'),
    copied: t('Скопировано', 'Copied'),
  })[key] || key

export const previewIssue = (error) =>
  /^previewPending:([1-9]\d{0,3}):([1-9]\d?)$/.exec(typeof error === 'string' ? error : error?.message)
export function explain(err) {
  const key = typeof err === 'string' ? err : err?.message
  const image = previewIssue(key)
  if (image)
    return t(
      `Блок ${image[1]}, изображение ${image[2]}. Копия для показа не открывается. Подождите немного и повторите проверку. Отправлять файл заново не нужно.`,
      `Block ${image[1]}, image ${image[2]}. The display copy could not be opened. Wait a moment and check again. No need to upload the file again.`,
    )
  if (typeof key === 'string' && key.startsWith('previewPending'))
    return t(
      'Не удалось проверить изображения. Повторите проверку.',
      'Could not verify the images. Try again.',
    )
  if (Object.hasOwn(draftMessages, key)) return t(...draftMessages[key])
  const text = {
    chooseFiles: t('Сначала выберите файлы.', 'Choose files first.'),
    playerLink: t(
      'Вставьте ссылку на проигрыватель или код iframe с адресом HTTPS.',
      'Paste a player URL or an iframe with an HTTPS address.',
    ),
    projectLink: t(
      'Укажите ссылку на проект HSE Design или его ID из 32 знаков.',
      'Enter an HSE Design project link or its 32-character ID.',
    ),
    tableShape: t(
      'Проверьте таблицу. Нужны заголовки, от 2 до 24 столбцов и от 2 до 1000 полных строк.',
      'Include headers, 2–24 columns and 2–1,000 complete rows.',
    ),
    chartNumber: t(
      'После первой колонки вводите только числа. Дробную часть отделите точкой или запятой.',
      'After the first column use numbers with a decimal point or comma.',
    ),
    chartEmpty: t(
      'Заполните все ячейки или уберите пустые строки и столбцы.',
      'Fill in each cell or remove empty rows and columns.',
    ),
    chartShares: t(
      'Для долей нужны названия и один столбец чисел от нуля. Хотя бы одно число должно быть больше нуля.',
      'Enter labels and one column of nonnegative numbers. At least one number must be positive.',
    ),
    fileCount: t('Проверьте число файлов для этого блока.', 'Check the number of files for this block.'),
    wrongFormat: t(
      'Проверьте расширение файла. Допустимые форматы указаны рядом с кнопкой.',
      'Check the file extension. Supported formats appear next to the button.',
    ),
    imageSize: t('Выберите непустое изображение до 16 МиБ.', 'Choose a nonempty image up to 16 MiB.'),
    posterSize: t(
      'Для превью модели нужен JPEG или PNG до 10 МиБ.',
      'Choose a JPEG or PNG up to 10 MiB for the model preview.',
    ),
    binarySize: t('Выберите непустой файл до 128 МиБ.', 'Choose a nonempty file up to 128 MiB.'),
    missingMedia: t(
      'В редакторе нет доступной копии файла.',
      'The editor has no accessible copy of this file.',
    ),
    localEditor: t(
      'Не удалось сохранить черновик в браузере. Проверьте свободное место.',
      'Could not save this draft in the browser. Check available storage.',
    ),
    exists: t('Этот черновик уже создан. Откройте журнал.', 'This draft already exists. Open Activity.'),
    upload: t(
      'Проверьте, сохранилось ли изображение в черновике.',
      'Check whether the draft contains the image.',
    ),
    position: t('Выберите место в списке блоков.', 'Choose a position in the block list.'),
    anchor: t(
      'Выберите другое название для пункта меню. Такое уже есть.',
      'Use a different menu label. That one is taken.',
    ),
    empty: t('Заполните пустое поле.', 'Fill in the empty field.'),
    text: t('Проверьте символы в тексте и разметку.', 'Check the text and markup.'),
    title: t('Введите название до 150 знаков.', 'Enter a title of up to 150 characters.'),
    id: t('У каждого блока должен быть свой ID.', 'Each block needs a unique ID.'),
    git: t('Проверьте историю Git в папке презентации.', 'Check the Git history in the presentation folder.'),
    dimensions: t(
      'Проверьте размер и пропорции изображения.',
      'Check the image dimensions and aspect ratio.',
    ),
    branch: t('Откройте линейную историю в ветке main.', 'Use the linear history on the main branch.'),
    noKey: t('Введите ключ из файла extension.key.', 'Enter the key from extension.key.'),
    unauthorized: t(
      'Ключ не подошёл. Скопируйте его из extension.key.',
      'Incorrect key. Copy it from extension.key.',
    ),
    offline: t(
      'Сервер недоступен. Запустите Pereplet и обновите страницу.',
      'The server is offline. Start Pereplet and refresh.',
    ),
    serverError: t('Проверьте соединение и повторите.', 'Check your connection and try again.'),
    timeout: t(
      'Сервер долго не отвечает. Обновите страницу и проверьте, что сохранилось.',
      'The server took too long to respond. Refresh and check what was saved before you try again.',
    ),
    path: t('Проверьте имя и расположение файла.', 'Check the file name and path.'),
    locked: t(
      'Pereplet сохраняет эту работу. Дождитесь окончания и попробуйте снова.',
      'Pereplet is saving the project. Try again when it finishes.',
    ),
    stale: t(
      'Работа изменилась. Обновите страницу и сравните версии.',
      'The project changed. Refresh and compare versions.',
    ),
    dirty: t(
      'Сначала сохраните текущие правки как отдельную версию.',
      'Save current changes as a separate version first.',
    ),
    staged: t(
      'В Git уже подготовлены изменения этого файла. Проверьте их перед сохранением.',
      'Review the changes already staged for this file in Git.',
    ),
    stale_media: t(
      'Обновите копии изображений перед переносом.',
      'Update the image copies before transferring.',
    ),
    tab: t(
      'Нажмите значок Pereplet во вкладке HSE Design и проверьте проект ещё раз.',
      'Click Pereplet on the HSE Design tab and check the project again.',
    ),
    resumeTabChanged: t(
      'Вкладка редактора изменилась. Вернитесь в журнал и снова проверьте черновик.',
      'The editor tab has changed. Return to Activity and check the draft again.',
    ),
    missing: t('Работа не найдена. Обновите библиотеку.', 'Project not found. Refresh the library.'),
    noFolder: t('Подключите папку библиотеки в настройках.', 'Connect a library folder in Settings.'),
    secret: t(
      'В файлах или истории Git может быть ключ доступа. Проверьте их перед отправкой.',
      'A file or Git commit may contain an access key. Check before sharing.',
    ),
    notEmpty: t(
      'В черновике уже есть блоки. Без общей версии сверка недоступна. Откройте пустой черновик без названия или с тем же названием и нажмите значок Pereplet.',
      'This draft already has blocks. There’s no common version to compare. Open an empty draft with no title or a matching title and click the Pereplet icon.',
    ),
    differentTitle: t(
      'Названия различаются. Скопируйте название из Pereplet в черновик и проверьте ещё раз.',
      'Set the editor title to match this Pereplet version and check again.',
    ),
    manualEdit: t(
      'Pereplet не может внести все правки в этот черновик. Внесите их в редакторе или перенесите версию в новый черновик.',
      'Pereplet cannot apply every change to this draft. Edit it in HSE Design or transfer the version to a new draft.',
    ),
    confirmRemove: t(
      'Сверьте список блоков и подтвердите удаление.',
      'Check the list of blocks and confirm removal.',
    ),
    unmatched: t(
      'Не удалось сопоставить блоки. Сохраните отдельную копию.',
      'Block matching failed. Save a separate copy.',
    ),
    ambiguous: t(
      'У блока несколько совпадений. Проверьте порядок и содержимое в редакторе.',
      'More than one block matches. Check the order and content in the editor.',
    ),
    uncertain: t(
      'Неясно, что сохранилось. Проверьте черновик и локальную версию, прежде чем продолжить.',
      'Pereplet could not confirm what was saved. Check the draft and local version before resuming.',
    ),
    uncertainUpload: t(
      'Сайт не вернул ID файла. Проверьте его в редакторе. Pereplet не станет загружать файл повторно.',
      'The site did not return a file ID. Check the editor. Pereplet will not upload the file again.',
    ),
    stopped: t('Перенос на паузе. Продолжить можно из журнала.', 'Transfer paused. Resume it from Activity.'),
    target: t(
      'Проверьте выбранный черновик или откройте журнал.',
      'Check the selected draft or open Activity.',
    ),
    busy: t(
      'Уже есть незавершённый перенос. Откройте журнал.',
      'Transfer already in progress. Open Activity.',
    ),
    invalid: t(
      'Перед переносом исправьте ошибки на вкладке «Превью».',
      'Fix the issues shown in Preview before transferring.',
    ),
    incomplete: t(
      'Часть блоков недоступна. Проверьте исходную работу.',
      'Some blocks are unavailable. Check the source.',
    ),
    same: t('Версии совпадают. Изменений нет.', 'Versions match. No changes to apply.'),
    unsupported: t('Неподдерживаемый блок', 'Unsupported block'),
    count: t('Нужно от 1 до 100 блоков.', 'Use 1 to 100 blocks.'),
    background: t('Введите цвет в формате #123ABC.', 'Use a hex color such as #123ABC.'),
    cover_format: t(
      'Выберите файл JPEG с расширением .jpg или .jpeg.',
      'Choose a JPEG file with a .jpg or .jpeg extension.',
    ),
    cover_size: t(
      'Нужна обложка шириной 1140 и высотой 1600 пикселей.',
      'Choose a cover exactly 1140 pixels wide and 1600 pixels high.',
    ),
    missing_cover: t('В папке оригиналов нет обложки.', 'The cover is missing from the originals folder.'),
    checking_cover: t('Подождите, пока откроется обложка.', 'Wait for the cover to load.'),
    existing_cover: t(
      'У презентации уже есть обложка. Выберите «Заменить обложку».',
      'This presentation already has a cover. Choose Replace cover.',
    ),
    backgroundUnconfirmed: t(
      'Редактор не подтвердил цвет фона. Проверьте его в карточке проекта.',
      'The editor did not confirm the background color. Check it in the project card.',
    ),
    coverUnconfirmed: t(
      'Редактор не подтвердил обложку. Проверьте карточку проекта и повторите проверку через «Журнал».',
      'The editor did not confirm the cover. Check the project card and try verifying it again in Activity.',
    ),
    coverRead: t(
      'Не удалось прочитать оригинал обложки. Повторите проверку через «Журнал».',
      'Could not read the original cover. Try verifying it again in Activity.',
    ),
    coverMismatch: t(
      'Обложка в карточке проекта отличается от отправленного файла. Сравните их перед продолжением.',
      'The cover in the project card differs from the uploaded file. Compare them before resuming.',
    ),
    missing_media: t('Добавьте недостающий файл.', 'Add the missing file.'),
    modelEndpoint: t(
      'Редактор не подтвердил адрес сервиса 3D. Откройте карточку проекта заново.',
      'Cannot verify the 3D service. Reopen the project.',
    ),
    player: t('Проверьте ссылку на проигрыватель.', 'Check the player URL.'),
    audio: t('Проверьте файл MP3 или WAV.', 'Check the MP3 or WAV file.'),
    model: t('Проверьте файл GLB или FBX.', 'Check the GLB or FBX file.'),
    chart: t('Проверьте значения в таблице.', 'Check the values in the table.'),
    single: t('Такой блок уже есть в работе.', 'The project already has a block of this type.'),
    url: t('Нужен полный адрес HTTPS без пароля.', 'Enter an HTTPS URL without credentials.'),
    collision: t(
      'У файлов совпадают имена. Переименуйте один из них. Одной смены регистра недостаточно.',
      'These file names match. Rename one using more than a change of case.',
    ),
    duplicate: t('ID уже занят. Обновите библиотеку.', 'ID already exists. Refresh the library.'),
    size: t('Файл превышает лимит.', 'File exceeds the size limit.'),
    unsafe_zip: t('Архив не прошёл проверку.', 'Archive failed safety checks.'),
    unsafe_git: t('Проверьте настройки и историю Git.', 'Check Git settings and history.'),
    incomplete_history: t(
      'История неполная. Выберите полный ZIP или начните новую историю.',
      'History is incomplete. Select the full ZIP or start a new history.',
    ),
    weight: t('Подготовленная копия больше 16 МиБ.', 'Optimized file exceeds 16 MiB.'),
    gif: t(
      'После сжатия изменилась анимация. Проверьте оригинал.',
      'Animation changed after compression. Check the original.',
    ),
    image: t('Проверьте формат изображения и имя файла.', 'Check the image format and file name.'),
    payload: t(
      'Проверьте, что вы заполнили все обязательные поля в нужном формате.',
      'Check field types and format.',
    ),
    json: t('Проверьте JSON проекта.', 'Check the project JSON.'),
    length: t('Текст превышает лимит.', 'Text exceeds the length limit.'),
    schema: t('Проверьте формат блока.', 'Check the block format.'),
    disk: t('Проверьте доступ к диску и свободное место.', 'Check disk space and access.'),
    clipboard: t('Выделите текст и скопируйте вручную.', 'Select the text and copy it manually.'),
  }[key]
  const detail = err?.detail || key
  if (
    locale === 'ru' &&
    err?.detail &&
    [
      'invalid',
      'audio',
      'chart',
      'player',
      'model',
      'single',
      'schema',
      'url',
      'length',
      'text',
      'path',
      'unsafe_zip',
      'unsafe_git',
      'dimensions',
      'collision',
      'weight',
      'image',
      'empty',
    ].includes(key)
  )
    return err.detail
  if (text) return text
  if (locale === 'ru') return detail || 'Проверьте данные и повторите действие.'
  const position = /^Блок (\d+)/.exec(detail)?.[1]
  const prefix = position ? 'Block ' + position + '. ' : ''
  const limit = /зн\. при лимите (\d+)|до (\d+) знаков/.exec(detail)
  if (limit) return prefix + 'Use up to ' + (limit[1] || limit[2]) + ' characters in this field.'
  const source = /(?:project|blocks)\.json/.exec(detail)?.[0]
  if (source) return 'Check ' + source + ' in the presentation folder.'
  // The upstream validator is also used outside Pereplet and returns
  // Russian errors. Translate its user-facing cases at the UI boundary.
  for (const [pattern, message] of [
    [/HSE-/, 'The editor changed. Refresh the draft and reopen Pereplet.'],
    [
      /не ответил|не подтвердил|не появился|отличается от плана|вложений/,
      'Check which blocks and images the editor saved before you try again.',
    ],
    [/изменился|вкладка/, 'Reopen the original draft and compare the latest changes.'],
    [/соавтор/, 'Use a draft without co-authors. You can add them after the transfer.'],
    [/одноязычный|LMS/, 'Use a single-language draft with no access restrictions, outside LMS.'],
    [/уже есть блоки/, 'Choose an empty draft. This one already has blocks.'],
    [
      /загрузить|изображения с площадки|отклонил файл|идентификатор файла/,
      'Check the image in the editor before you try again.',
    ],
    [
      /редактор|черновик|лонгрид|HTTP|Войдите/i,
      'Check that you are signed in and have the right project open in HSE Design.',
    ],
    [/пункт меню повторяется/, 'Each menu label must be unique.'],
    [/цвет задаётся/, 'Choose a hex color such as #123ABC.'],
    [
      /h3|разметки|тег|HTML|ссылку HTTPS/,
      'Check closing tags, span styles and HTTPS links. Use the examples under the text field.',
    ],
    [/нужен непустой текст/, 'Enter some text.'],
    [/обычный текст/, 'Remove angle brackets or unsupported formatting.'],
    [/нужно файлов/, 'Check how many images this block needs.'],
    [
      /разрешение|отношение ширины/,
      'Use up to 5262 pixels on the long side and 3720 on the short side. The width must be at least 60% of the height.',
    ],
    [/16 МиБ/, 'Choose an intact file up to 16 MiB.'],
    [/формат файла|имя JPG/, 'Choose a valid JPG, PNG or GIF file and use its name without the path.'],
    [/JSON|версия формата|неизвестное поле/, 'Check the project JSON and use format version 1.'],
    [/блоков за импорт/, 'Use 1 to 100 blocks.'],
  ])
    if (pattern.test(detail)) {
      const code = String(detail).match(/HSE-[\w-]+|HTTP \d+/)?.[0]
      return prefix + message + (code ? ' ' + code : '')
    }
  return prefix + 'Check the project files and connection, then try again.'
}
