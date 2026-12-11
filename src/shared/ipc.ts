export const IPC = {
  enginesList: 'engines:list',
  engineScan: 'engine:scan',
  engineAdd: 'engine:add',
  engineRemove: 'engine:remove',
  engineDefault: 'engine:setDefault',
  engineReveal: 'engine:reveal',

  projectsList: 'projects:list',
  projectAdd: 'project:add',
  projectCreate: 'project:create',
  projectScan: 'project:scan',
  projectScanCancel: 'project:scanCancel',
  projectUpdate: 'project:update',
  projectRemove: 'project:remove',
  projectDelete: 'project:delete',
  projectRefresh: 'project:refresh',
  projectReveal: 'project:reveal',
  projectGit: 'project:git',

  catalogQuery: 'catalog:query',
  installStart: 'install:start',
  jobCancel: 'install:cancel',
  jobPause: 'install:pause',
  jobResume: 'install:resume',
  jobsList: 'jobs:list',
  jobsClear: 'jobs:clear',
  componentRemove: 'component:remove',
  componentsRootChange: 'components:rootChange',

  launchStart: 'launch:start',
  launchStop: 'launch:stop',
  sessionsList: 'launch:list',
  launchLogs: 'launch:logs',

  envCheck: 'env:check',
  envWriteAndroid: 'env:writeAndroid',
  androidPackages: 'android:packages',

  settingsGet: 'settings:get',
  settingsSet: 'settings:set',

  pickFolder: 'dialog:pickFolder',
  pickFile: 'dialog:pickFile',
  openPath: 'shell:openPath'
} as const

export const EVT = {
  job: 'evt:job',
  log: 'evt:log',
  sessionExit: 'evt:sessionExit',
  changed: 'evt:changed',
  openProject: 'evt:openProject'
} as const
