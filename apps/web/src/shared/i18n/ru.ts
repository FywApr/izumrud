/**
 * Русские тексты интерфейса. Для добавления языка создайте объект того же типа (Messages)
 * и подключите его в shared/i18n/index.ts — компоненты читают тексты только через useMessages().
 */
import { ruChildren } from './ru.children';
import { ruBranches } from './ru.branches';
import { ruSchedule } from './ru.schedule';
import { ruCare } from './ru.care';
import { ruEnrollments } from './ru.enrollments';
import { ruFinance } from './ru.finance';
import { ruEmployees } from './ru.employees';
import { ruSubstitutions } from './ru.substitutions';
import { ruRanks } from './ru.ranks';
import { ruPayroll } from './ru.payroll';
import { ruPayrollPay } from './ru.payroll-pay';
import { ruAnalytics } from './ru.analytics';
import { ruIntegrations } from './ru.integrations';
import { ruBitrix24 } from './ru.bitrix24';
import { ruLifecycle } from './ru.lifecycle';
import { ruMyBase } from './ru.my-base';
import { ruReports } from './ru.reports';
import { ruExpenses, ruPnl } from './ru.pnl';
import { ruAnalyticsDashboard } from './ru.analytics-dashboard';
import { ruFranchise } from './ru.franchise';
import { ruFranchiseReports } from './ru.franchise-reports';
import { ruFranchiseLaunch } from './ru.franchise-launch';
import { ruFranchiseNetwork } from './ru.franchise-network';
import { ruIntegrationsRegistry } from './ru.integrations-registry';
import { ruChecklists } from './ru.checklists';
import { ruAcademy } from './ru.academy';
import { ruLibrary } from './ru.library';
import { ruTimesheet } from './ru.timesheet';
import { ruRoyalty } from './ru.royalty';
import { ruWorkCalendar } from './ru.work-calendar';
import { ruFranchiseGaps } from './ru.franchise-gaps';
import { ruHome } from './ru.home';
import { ruMop } from './ru.mop';
import { ruDiscounts } from './ru.discounts';
import { ruSalePay } from './ru.sale-payment';

export const ru = {
  cp: ruChildren,
  en: ruEnrollments,
  care: ruCare,
  br: ruBranches,
  sch: ruSchedule,
  fin: ruFinance,
  emp: ruEmployees,
  subs: ruSubstitutions,
  ranks: ruRanks,
  pay: ruPayroll,
  payPay: ruPayrollPay,
  an: ruAnalytics,
  crm: ruIntegrations,
  bx: ruBitrix24,
  lc: ruLifecycle,
  mb: ruMyBase,
  rep: ruReports,
  pnl: ruPnl,
  exp: ruExpenses,
  ad: ruAnalyticsDashboard,
  fr: ruFranchise,
  roy: ruRoyalty,
  frr: ruFranchiseReports,
  frl: ruFranchiseLaunch,
  frn: ruFranchiseNetwork,
  reg: ruIntegrationsRegistry,
  cl: ruChecklists,
  lib: ruLibrary,
  acad: ruAcademy,
  tsh: ruTimesheet,
  wcal: ruWorkCalendar,
  fg: ruFranchiseGaps,
  mop: ruMop,
  home: ruHome,
  sp: ruSalePay,
  disc: ruDiscounts,
  app: {
    name: 'IZUMRUD',
    tagline: 'Сеть школ гимнастики',
    brand: 'ИЗУМРУД',
    brandSubtitle: 'Школа художественной гимнастики',
    motto: 'Развиваем таланты сегодня для больших побед завтра',
  },
  nav: {
    home: 'Главная',
    childrenParents: 'Дети и родители',
    enrollments: 'Зачисление и услуги',
    branches: 'Филиалы',
    franchise: 'Франчайзинговая сеть',
    checklists: 'Чек-листы и аудиты',
    library: 'Библиотека',
    academy: 'Академия',
    timesheet: 'Учёт рабочего времени',
    groupsHalls: 'Группы и залы',
    schedule: 'Расписание',
    substitutions: 'Замены тренеров',
    attendance: 'Посещаемость',
    trials: 'Пробные занятия',
    finance: 'Финансы и оплаты',
    employees: 'Сотрудники',
    ranks: 'Разряды',
    payroll: 'Зарплата',
    earningsBasis: 'Мой заработок (база)',
    myPayslips: 'Мой расчётный лист',
    myBase: 'Моя база',
    clientWorkAnalytics: 'Аналитика клиентской работы',
    leaveReasonsReport: 'Причины ухода',
    coachesAnalytics: 'Аналитика тренеров',
    reports: 'Отчёты',
    reportBuilder: 'Конструктор отчётов',
    kpiDashboard: 'Управленческий дашборд',
    kpiEmployees: 'Сотрудники (аналитика)',
    kpiTrials: 'Пробные и продажи',
    kpiCapacity: 'Мощность филиалов',
    pnl: 'ОПиУ',
    expenses: 'Расходы',
    myCoachDashboard: 'Мой дашборд',
    settings: 'Настройки',
    mainSection: 'Разделы',
    openMenu: 'Открыть меню',
    closeMenu: 'Закрыть меню',
  },
  navGroups: {
    main: 'Главное',
    mine: 'Моё',
    clients: 'Клиенты',
    lessons: 'Занятия',
    finance: 'Финансы',
    staff: 'Персонал',
    analytics: 'Аналитика',
    organization: 'Организация и настройки',
  },
  auth: {
    title: 'Вход в систему',
    subtitle: 'Используйте рабочую учётную запись',
    email: 'Email',
    emailPlaceholder: 'name@example.com',
    password: 'Пароль',
    showPassword: 'Показать пароль',
    hidePassword: 'Скрыть пароль',
    submit: 'Войти',
    submitting: 'Вход…',
    invalidEmail: 'Укажите корректный email',
    passwordRequired: 'Введите пароль',
    invalidCredentials: 'Неверный email или пароль',
    tooManyRequests: 'Слишком много попыток входа. Повторите через минуту.',
    genericError: 'Не удалось выполнить вход. Попробуйте ещё раз.',
    sessionExpired: 'Сессия истекла. Войдите снова.',
    logout: 'Выйти',
    changePassword: 'Сменить пароль',
    logoutAll: 'Выйти на всех устройствах',
    logoutAllConfirmTitle: 'Завершить все сеансы?',
    logoutAllConfirmText:
      'Все активные сеансы этой учётной записи на всех устройствах будут завершены, включая текущий.',
    checkingSession: 'Проверка сеанса…',
  },
  account: {
    passwordTitle: 'Смена пароля',
    passwordRequiredNote:
      'Ваш пароль временный. Чтобы продолжить работу, задайте новый пароль — до этого остальные разделы недоступны.',
    passwordNote: 'После смены пароля остальные ваши сеансы будут завершены. Минимум 12 символов.',
    currentPassword: 'Текущий пароль',
    newPassword: 'Новый пароль',
    confirmPassword: 'Повторите новый пароль',
    currentRequired: 'Введите текущий пароль',
    newMin: 'Не менее 12 символов',
    newMax: 'Не более 256 символов',
    newDiffers: 'Новый пароль должен отличаться от текущего',
    confirmMismatch: 'Пароли не совпадают',
    submit: 'Сменить пароль',
    submitting: 'Сохранение…',
    done: 'Пароль изменён',
    back: 'Назад',
    wrongCurrent: 'Неверный текущий пароль',
  },
  common: {
    loading: 'Загрузка…',
    monthWord: 'месяц',
    yearWord: 'год',
    /** Человекочитаемые названия технических источников данных (ключ — префикс идентификатора). */
    sources: {
      AcademySummaryService: 'Академия',
      'SummaryService.audits': 'Аудиты',
      'SummaryService.checklists': 'Чек-листы',
      TrialsAnalyticsService: 'Пробные занятия',
      'KpiFinanceBlockService.finance:PAID': 'Оплаты',
      KpiFinanceBlockService: 'Финансы',
      'KpiDashboardService.dashboard:AVG_ATTENDANCE': 'Посещаемость',
      KpiDashboardService: 'Показатели сети',
      RoyaltyService: 'Роялти',
      RestrictedModeService: 'ограниченный режим',
      franchise_profiles: 'Профиль франчайзи и документы',
      franchise_registration_documents: 'Профиль франчайзи и документы',
      franchise_transfer_acts: 'Профиль франчайзи и документы',
      franchise_reports: 'Отчётность франчайзи',
      'franchise.registration': 'Регистрация франчайзи',
      client_work: 'Работа с клиентами',
      PAYROLL_POSTING: 'Зарплата',
    } as Record<string, string>,
    dateField: {
      format: 'Введите дату в формате ДД.ММ.ГГГГ',
      notInCalendar: 'Такой даты нет в календаре',
      notBefore: (d: string) => `Не раньше ${d}`,
      notAfter: (d: string) => `Не позже ${d}`,
      openCalendar: 'Открыть календарь',
      calendar: 'Календарь',
      time: 'Время',
    },
    fileInput: {
      choose: 'Выбрать файл',
      chooseMany: 'Выбрать файлы',
      none: 'Файл не выбран',
      noneMany: 'Файлы не выбраны',
      remove: 'Убрать файл',
      removeMany: 'Убрать файлы',
      count: (n: number) => `Выбрано файлов: ${n}`,
    },
    scrollHint: 'Таблица шире экрана: прокрутите её по горизонтали',
    organization: 'Организация',
    retry: 'Повторить',
    cancel: 'Отмена',
    confirm: 'Подтвердить',
    reset: 'Сбросить',
    search: 'Поиск',
    filters: 'Фильтры',
    noData: 'Нет данных',
    errorTitle: 'Не удалось загрузить данные',
    errorText: 'Проверьте подключение и повторите попытку.',
    forbiddenTitle: 'Недостаточно прав',
    forbiddenText: 'У вас нет доступа к этому разделу. Обратитесь к администратору.',
    notFoundTitle: 'Страница не найдена',
    notFoundText: 'Проверьте адрес или вернитесь на главную.',
    toHome: 'На главную',
    page: 'Страница',
    of: 'из',
    rowsPerPage: 'Строк на странице',
    shown: 'Показано',
    showBy: 'Показывать по',
    previous: 'Назад',
    next: 'Вперёд',
    total: 'Всего',
    yes: 'Да',
    no: 'Нет',
    unexpectedError: 'Произошла непредвиденная ошибка',
    chunkLoadTitle: 'Не удалось загрузить страницу',
    chunkLoadText:
      'Возможно, вышла новая версия приложения или пропало соединение. Обновите страницу.',
    reloadPage: 'Обновить страницу',
  },
  modules: {
    preparingTitle: 'Модуль готовится',
    preparingText:
      'Раздел будет доступен после реализации функций, перечисленных ниже. Данные и действия здесь пока не отображаются.',
  },
  dashboard: {
    greeting: 'Здравствуйте',
    subtitle: 'Рабочее пространство IZUMRUD',
    accessTitle: 'Ваш доступ',
    accessEmpty: 'Назначения доступа отсутствуют. Обратитесь к администратору системы.',
    systemTitle: 'Состояние системы',
    modulesTitle: 'Разделы системы',
    moduleStatusPreparing: 'Готовится',
    moduleStatusReady: 'Доступен',
    lastLogin: 'Последний вход',
  },
  settings: {
    title: 'Настройки',
    sectionsLabel: 'Разделы настроек',
    profile: 'Профиль',
    security: 'Безопасность',
    roles: 'Роли и разрешения',
    audit: 'Журнал аудита',
    templates: 'Шаблоны документов',
    email: 'Email',
    status: 'Статус',
    permissions: 'Разрешения',
    assignments: 'Назначения доступа',
    role: 'Роль',
    scope: 'Область',
    validFrom: 'Действует с',
    validTo: 'Действует до',
    indefinitely: 'бессрочно',
    sessionsTitle: 'Сеансы',
    sessionsText:
      'Если вы входили с чужого устройства или подозреваете компрометацию пароля, завершите все сеансы.',
    rolesReadOnly:
      'Справочник только для просмотра. Назначение разрешений ролям меняется по решению руководства.',
    noPermissions: 'нет разрешений',
  },
  audit: {
    time: 'Время',
    action: 'Действие',
    entity: 'Объект',
    actor: 'Автор',
    system: 'Система',
    requestId: 'ID запроса',
    actionFilter: 'Код действия',
    actionFilterPlaceholder: 'например, auth.login',
    entityFilter: 'Тип объекта',
    entityFilterPlaceholder: 'например, User',
    empty: 'Записей не найдено',
    emptyText: 'Измените фильтры или проверьте область доступа.',
  },
  scope: {
    NETWORK: 'Вся сеть',
    ORGANIZATION: 'Организация',
    BRANCH: 'Филиал',
  },
  organizationType: {
    OWN: 'Собственная',
    FRANCHISE: 'Франчайзи',
  },
  userStatus: {
    ACTIVE: 'Активен',
    BLOCKED: 'Заблокирован',
  },
  health: {
    up: 'Работает',
    down: 'Недоступно',
    database: 'База данных',
    redis: 'Очереди (Redis)',
    storage: 'Файловое хранилище',
    unknown: 'Нет данных',
  },
};

export type Messages = typeof ru;
