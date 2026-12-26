# WatchChoose — дизайн и архитектура

Исследование от 26 декабря 2026.

## Визуальные принципы

- [Apple Liquid Glass](https://developer.apple.com/documentation/technologyoverviews/liquid-glass), [Human Interface Guidelines: Materials](https://developer.apple.com/design/human-interface-guidelines/materials): стекло — функциональный слой над контентом; навигация, кнопки, раскрывающиеся панели, а не каждый постер. В WatchChoose это полупрозрачные контролы с мягким градиентом, контрастными контурами и сдержанным бликом. Не копируем интерфейсы Apple и не называем CSS-эффект нативным Liquid Glass.
- [Microsoft Fluent / Mica / Acrylic](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/materials): Mica — длительные поверхности, Acrylic — временные меню, Smoke — затемнение модального слоя. Используются Windows title bar overlay и Mica на поддерживаемых версиях Windows 11 плюс CSS-фолбэк для Windows 10. Внутренние панели не размывают каждую карточку, чтобы сохранить производительность.
- [Microsoft Acrylic](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic): не наслаиваем размытие и не загромождаем визуальные поверхности.
- Кинематографичная композиция: большой фон выбранного фильма, информационный слой слева, компактная коллекция с постерами 2:3. Контрастный текст, отсутствие искусственных оценок/постеров. При наведении — раскрытие текста и смена фоновой карточки. Клавиатурный фокус эквивалентен наведению, отключение анимаций через prefers-reduced-motion.

## Выбор стека

Electron быстрее доводит до готового Windows-приложения текущий JS-проект, позволяет работать с файловой системой и VLC без сетевого backend. WinUI 3 дал бы нативные материалы, но потребовал бы переписать проект на .NET/XAML и усложнил бы сборку. Tauri меньше по размеру, но потребовал бы внедрения Rust и WebView2. Для этой небольшой личной медиатеки выбран Electron 45 с обновлённым Chromium, статическим renderer, ограниченным IPC, атомарным JSON и кешем изображений. SQLite может потребоваться экстремально большой коллекции; индекс не хранит бинарные видео.

- [Electron security](https://www.electronjs.org/docs/latest/tutorial/security)
- [Electron title bar](https://www.electronjs.org/docs/latest/tutorial/custom-title-bar)
- [Electron releases](https://releases.electronjs.org/?channel=stable)
- [TMDB FAQ and attribution](https://developer.themoviedb.org/docs/faq)
- [TMDB image basics](https://developer.themoviedb.org/docs/image-basics)
- [TMDB append to response](https://developer.themoviedb.org/docs/append-to-response)

## Поток данных

Выбранные источники → сканер (не читает видео) → нормализация имени → группировка title/year/seasons → локальный индекс → TMDB search + details/credits → кеш постеров и backdrop → renderer. По щелчку ID файла проходит проверку относительно разрешённых корней → запуск VLC без shell.

## Компромиссы

Пользователь должен подтвердить сканирование, иметь доступ к дискам, установить VLC и подключить персональный ключ TMDB. Скачивание изображения производится только с TMDB CDN. Сетевые/отключённые диски и файловые ACL могут ограничить поиск. Вся Windows-сборка x64 без цифровой подписи. Проверка реальной коллекции, качества TMDB на произвольных именах, скорости на огромных дисках и запуска установленного VLC требует тестирования на ноутбуке пользователя.
