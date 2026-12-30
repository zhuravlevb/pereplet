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
    heading: t('Заголовок', 'Heading'),
    image: t('Изображение', 'Image'),
    pair: t('Два изображения', 'Image pair'),
    slider: t('Галерея', 'Gallery'),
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
    search: t('Найти презентацию', 'Find a presentation'),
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
    pull: t('Сохранить в Pereplet', 'Save to Pereplet'),
    sync: t('Сверить изменения', 'Compare changes'),
    local: t('В Pereplet', 'In Pereplet'),
    remote: t('В редакторе', 'In editor'),
    start: t('Начинаем перенос', 'Starting transfer'),
    resume: t('Продолжить', 'Resume'),
    sending: t('Сохраняем', 'Saving'),
    uploaded: t('Файл загружен', 'File uploaded'),
    created: t('Черновик создан', 'Draft created'),
    confirmed: t('Блок проверен', 'Block verified'),
    reconciled: t('Результат проверен', 'Result verified'),
    saved: t('Версия сохранена', 'Version saved'),
    running: t('В процессе', 'In progress'),
    done: t('Перенос завершён', 'Transfer complete'),
    paused: t('На паузе', 'Paused'),
    stopped: t('Остановлено', 'Stopped'),
    unknown: t('Нужна сверка', 'Needs verification'),
    create: t('Создание черновика', 'Creating draft'),
    upload: t('Загрузка изображения', 'Uploading image'),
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

export function explain(err) {
  const key = typeof err === 'string' ? err : err?.message
  const text = {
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
      'Ответ задерживается. Обновите состояние перед повтором.',
      'Response timed out. Refresh before retrying.',
    ),
    path: t('Проверьте имя и расположение файла.', 'Check the file name and path.'),
    locked: t(
      'Проект занят. Повторите после завершения записи.',
      'Project is busy. Wait until saving finishes.',
    ),
    stale: t(
      'Данные изменились. Обновите просмотр и сравните версии.',
      'Data has changed. Refresh and compare versions.',
    ),
    dirty: t('Сохраните правки отдельной версией.', 'Save current changes as a separate version first.'),
    staged: t(
      'В индексе Git уже есть изменения этого файла.',
      'Git already has staged changes to this file.',
    ),
    stale_media: t(
      'Обновите копии изображений перед переносом.',
      'Prepare new image copies before transfer.',
    ),
    tab: t(
      'Нажмите значок Pereplet во вкладке HSE Design и проверьте проект ещё раз.',
      'Click Pereplet on the HSE Design tab and check the project again.',
    ),
    missing: t('Работа не найдена. Обновите библиотеку.', 'Project not found. Refresh the library.'),
    noFolder: t('Подключите доступную папку библиотеки.', 'Connect an available library folder.'),
    secret: t(
      'Возможный секрет. Проверьте файлы и историю Git.',
      'Possible credential. Check the files and Git history.',
    ),
    notEmpty: t(
      'Черновик занят. Выберите пустой или откройте сверку связанной работы.',
      'Draft has content. Choose an empty draft or compare the linked project.',
    ),
    differentTitle: t(
      'Укажите в редакторе такое же название, как у версии Pereplet, и повторите проверку.',
      'Set the editor title to match this Pereplet version and check again.',
    ),
    readOnly: t(
      'Запись недоступна. Войдите в аккаунт и откройте отдельный пустой черновик.',
      'Read-only project. Sign in and open a separate empty draft.',
    ),
    manualEdit: t(
      'Адаптер HSE поддерживает добавление в конец. Для этих изменений используйте отдельный пустой черновик.',
      'The HSE adapter supports appending only. Use a separate empty draft for these changes.',
    ),
    unmatched: t(
      'Не удалось сопоставить блоки. Сохраните отдельную копию.',
      'Block matching failed. Save a separate copy.',
    ),
    ambiguous: t(
      'Блоки нельзя сопоставить однозначно. Проверьте редактор.',
      'Ambiguous block mapping. Check the editor.',
    ),
    uncertain: t(
      'Ответ не подтверждён. Проверьте фактическое состояние перед продолжением.',
      'Result not confirmed. Inspect the actual state before resuming.',
    ),
    uncertainUpload: t(
      'Загрузчик не вернул ID. Проверьте файлы в редакторе. Повтор автоматически не выполняется.',
      'The upload returned no ID. Check the files in the editor. No automatic retry.',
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
    invalid: t('Исправьте замечания перед переносом.', 'Resolve issues before transferring.'),
    incomplete: t(
      'Часть блоков недоступна. Проверьте исходную работу.',
      'Some blocks are unavailable. Check the source.',
    ),
    same: t('Версии совпадают. Записывать нечего.', 'Versions match. Nothing to write.'),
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
    missing_media: t('Добавьте недостающее изображение.', 'Add the missing image.'),
    collision: t('Имена файлов совпадают без учёта регистра.', 'File names differ only by case.'),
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
    payload: t('Проверьте типы и формат полей.', 'Check field types and format.'),
    json: t('Проверьте JSON проекта.', 'Check the project JSON.'),
    length: t('Текст превышает лимит.', 'Text exceeds the length limit.'),
    schema: t('Проверьте формат блока.', 'Check the block format.'),
    disk: t('Проверьте доступ к диску и свободное место.', 'Check disk space and access.'),
    clipboard: t('Выделите путь и скопируйте вручную.', 'Select the path and copy it manually.'),
  }[key]
  const detail = err?.detail || key
  if (text) return text
  if (locale === 'ru') return detail || 'Проверьте данные и повторите действие.'
  if (/HSE-|редактор|черновик|HTTP/.test(detail))
    return (
      'Check the HSE editor, sign-in and draft state. ' + (detail.match(/HSE-[\w-]+|HTTP \d+/)?.[0] || '')
    )
  return 'Check the file, block format and connection, then try again.'
}
