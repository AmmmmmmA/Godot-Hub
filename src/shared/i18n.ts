/**
 * 极简 i18n：中文原文就是 key，英文词典只补翻译。
 *
 * 为什么不用语义 key：整个界面是中文写出来的，几百条文案如果都先发明一套 key，
 * 改动量翻倍还容易漏。直接用中文原文当 key，缺翻译时回退原文，永远不会出现「[missing key]」。
 *
 * 插值用 `{name}`；`values.count` 存在时，英文条目里的 `a|b` 会按单复数二选一。
 */
export type Locale = 'zh-CN' | 'en-US'

export const LOCALES: { id: Locale; label: string }[] = [
  { id: 'zh-CN', label: '简体中文' },
  { id: 'en-US', label: 'English' }
]

export const DEFAULT_LOCALE: Locale = 'zh-CN'

export type Values = Record<string, string | number>
export type T = (source: string, values?: Values) => string

/** 系统语言 → 支持的两种之一；认不出来按默认 */
export const normalizeLocale = (input?: string | null): Locale => {
  const lower = String(input ?? '').toLowerCase()
  if (lower.startsWith('zh')) return 'zh-CN'
  if (lower.startsWith('en')) return 'en-US'
  return DEFAULT_LOCALE
}

export const localeLabel = (locale: Locale): string =>
  LOCALES.find((item) => item.id === locale)?.label ?? locale

/** 中文原文 → 英文。`a|b` 为单数|复数，仅在传了 values.count 时生效 */
const EN: Record<string, string> = {
  // ── 通用 ────────────────────────────────────────────────
  '关闭': 'Close',
  '取消': 'Cancel',
  '保存': 'Save',
  '保存中…': 'Saving…',
  '清空': 'Clear',
  '重试': 'Retry',
  '继续': 'Resume',
  '暂停': 'Pause',
  '删除': 'Delete',
  '打开': 'Open',
  '卸载': 'Uninstall',
  '下载': 'Download',
  '下载中': 'Downloading',
  '写入': 'Write',
  '写入中…': 'Writing…',
  '检查中…': 'Checking…',
  '扫描中…': 'Scanning…',
  '读取中…': 'Loading…',
  '就绪': 'Ready',
  '已就绪': 'Up to date',
  '已安装': 'Installed',
  '已配置': 'Configured',
  '未安装': 'Not installed',
  '未安装（可选）': 'Not installed (optional)',
  '未验证': 'Unverified',
  '未生成': 'Not created',
  '待补全': 'Incomplete',
  '待安装': 'Not installed',
  '失败': 'Failed',
  '已完成': 'Done',
  '校验中': 'Verifying',
  '安装中': 'Installing',
  '排队中': 'Queued',
  '已暂停': 'Paused',
  '已取消': 'Cancelled',
  '展开': 'Expand',
  '收起': 'Collapse',
  '默认': 'Default',
  '必需': 'Required',
  '可用': 'Available',
  '不可用': 'Unavailable',
  '缺失': 'Missing',
  '未知': 'Unknown',
  '位置': 'Location',
  '状态': 'Status',
  '平台': 'Platform',
  '参数': 'Args',
  '重新检查': 'Re-check',
  '重新安装': 'Reinstall',
  '重新拉取': 'Fetch again',
  '刷新清单': 'Refresh list',
  '刷新状态': 'Refresh state',
  '刷新 Git': 'Refresh Git',
  '更多操作': 'More actions',
  '清理已完成任务': 'Clear finished jobs',
  '刚刚': 'just now',
  '从未打开': 'never opened',
  '未知项目': 'Unknown project',
  '未知版本': 'unknown version',
  '{count} 分钟': '{count} min',
  '{count} 分钟前': '{count} min ago',
  '{count} 小时': '{count} hour|{count} hours',
  '{count} 小时前': '{count} hour ago|{count} hours ago',
  '{count} 天': '{count} day|{count} days',
  '{count} 天前': '{count} day ago|{count} days ago',

  // ── 侧栏 / 顶栏 ─────────────────────────────────────────
  '项目': 'Projects',
  '引擎': 'Engines',
  '工具链': 'Toolchains',
  '设置': 'Settings',
  'v0.1.0 · 本地方案': 'v0.1.0 · Local-first',
  '版本归属、标签与一键启动': 'Version binding, tags, one-click launch',
  '本机扫描 · 官方下载 · 导出模板': 'Local scan · Official downloads · Templates',
  '导出平台 · 组件 · Godot 编辑器设置': 'Platforms · Components · Godot editor settings',
  '项目根、扫描与启动行为': 'Roots, scanning and launch behaviour',
  '搜索项目 / 路径 / 版本 / 标签': 'Search name / path / version / tag',
  '{version} · 共 {count} 个': '{version} · {count} total',
  '尚未登记引擎': 'No engines registered',
  '{count} 个项目 · {missing} 个缺失': '{count} project · {missing} missing|{count} projects · {missing} missing',

  // ── 项目页 ──────────────────────────────────────────────
  '新建项目': 'New project',
  '添加项目': 'Add project',
  '添加项目文件': 'Add project file',
  '扫描目录': 'Scan folders',
  '停止扫描': 'Stop scan',
  '还没有项目': 'No projects yet',
  '用已登记的引擎新建一个，或添加已有的 project.godot。':
    'Create one with a registered engine, or add an existing project.godot.',
  '扫描项目根目录': 'Scan project roots',
  '没有匹配「{query}」的项目': 'No projects match "{query}"',
  '试试项目名、路径、版本号或标签。': 'Try a name, path, version or tag.',
  '目录缺失': 'Folder missing',
  '打开项目': 'Open project',
  '打开详情': 'Open details',
  '在资源管理器中显示': 'Show in File Explorer',
  '启动参数…': 'Launch arguments…',
  '从列表移除': 'Remove from list',
  '删除项目': 'Delete project',
  '启动参数': 'Launch arguments',
  '启动参数：{args}': 'Launch arguments: {args}',
  '未绑定引擎': 'No engine bound',
  '{version} 未绑定': '{version} (unbound)',
  '默认排序': 'Default order',
  '最近打开': 'Recently opened',
  '名称': 'Name',
  '占用空间': 'Size',
  '多选': 'Multi-select',
  '完成多选': 'Done selecting',
  '全选': 'Select all',
  '全选当前列表': 'Select all items in the current list',
  '排序方式': 'Sort by',
  '已选 {count} 项': '{count} item selected|{count} items selected',
  '取消选择': 'Clear selection',
  '移除所选': 'Remove selected',
  '删除所选': 'Delete selected',
  '选择 {name}': 'Select {name}',
  '项目占用（不含 .godot / .git 等生成目录）':
    'Project size (excluding generated folders such as .godot / .git)',
  '从列表中移除所选 {count} 个项目？\n\n只取消 Godot Hub 的登记，磁盘上的项目文件不会被删除。':
    'Remove the {count} selected projects from the list?\n\nThis only unregisters them from Godot Hub; files on disk are kept.',
  '删除所选 {count} 个项目及整个目录？\n\n{names}\n\n目录会移入回收站，可用「还原」找回；在 Hub 内无法撤销。':
    'Delete the {count} selected projects and their folders?\n\n{names}\n\nFolders go to the recycle bin and can be restored there; this cannot be undone inside the Hub.',
  '已删除 {count} 个项目，目录已移入回收站':
    '{count} project deleted; folders moved to the recycle bin|{count} projects deleted; folders moved to the recycle bin',
  '已移除 {count} 个项目，磁盘文件保留':
    '{count} project removed; files on disk kept|{count} projects removed; files on disk kept',
  '完成 {done} 个，{failed} 个失败：{names}': '{done} done, {failed} failed: {names}',

  // ── 项目抽屉 ────────────────────────────────────────────
  '引擎绑定': 'Engine binding',
  '自动匹配': 'Auto match',
  '手动指定：项目声明的版本变了也不会自动换引擎':
    'Pinned: a change to the declared version will not switch engines',
  '自动匹配：按 project.godot 的版本与渲染器选择，扫描/刷新后重新计算':
    'Auto: chosen from project.godot version and renderer, recalculated on scan/refresh',
  '绑定版本与项目声明的 {version} 不一致，打开时会触发资源重新导入':
    'Bound engine differs from the declared {version}; opening will reimport assets',
  '项目声明': 'Project declares',
  '渲染器未知': 'renderer unknown',
  '需要 .NET (mono)': 'needs .NET (mono)',
  '标准版': 'Standard',
  '版本控制': 'Version control',
  '有改动': 'Modified',
  '不是 Git 仓库': 'Not a Git repository',
  '标签': 'Tags',
  '用逗号分隔，例如: 3a, fps, 原型': 'Comma separated, e.g. 3a, fps, prototype',
  '使用情况': 'Usage',
  '打开 {count} 次 · 最近 {when}': 'Opened {count} times · last {when}',
  '运行中': 'Running',
  'pid {pid} · 已运行 {when}': 'pid {pid} · running for {when}',
  '项目管理': 'Project management',
  '移出列表': 'Remove from list',
  '只取消 Hub 登记，磁盘文件保持不动': 'Unregisters it in the Hub only; files on disk stay',
  '整个目录移入回收站，可还原': 'Moves the whole folder to the recycle bin (restorable)',
  '打开目录': 'Open folder',
  '打开编辑器': 'Open editor',
  '运行': 'Run',
  '调试': 'Debug',
  '编辑器': 'Editor',

  // ── 引擎页 ──────────────────────────────────────────────
  '下载引擎': 'Download engine',
  '扫描本机': 'Scan this PC',
  '添加本地 exe': 'Add local .exe',
  '添加本地 Godot.app': 'Add local Godot.app',
  '{count} 个引擎': '{count} engine|{count} engines',
  '引擎库是空的': 'No engines yet',
  '先从官方下载一个版本，或用「添加本地 exe / Godot.app」登记本机已有的引擎。':
    'Download a version from the official site first, or use "Add local exe / Godot.app" to register an existing engine on this machine.',
  '扫描 Hub 引擎库与设置里的引擎搜索目录': 'Scan the Hub engine library and the engine search folders in Settings',
  '文件缺失': 'File missing',
  '管理': 'Manage',
  '管理模块': 'Manage modules',
  '设为默认编辑器': 'Set as default editor',
  '从列表移除（保留文件）': 'Remove from list (keep files)',
  '删除引擎文件': 'Delete engine files',
  '导出模板': 'Export templates',
  'Windows': 'Windows',
  'Android': 'Android',
  'Gradle': 'Gradle',
  '.NET': '.NET',
  '.NET 模板': '.NET templates',
  '标准模板': 'Standard templates',
  '扫描完成，共 {count} 个引擎': 'Scan finished, {count} engine|Scan finished, {count} engines',
  '已添加 {version} {flavor}': 'Added {version} {flavor}',
  '删除 {label} 的整个安装目录？\n\n{path}\n\n目录会移入回收站，可还原。':
    'Delete the whole install folder for {label}?\n\n{path}\n\nThe folder moves to the recycle bin and can be restored.',
  '从列表中移除 {label}？\n\n磁盘上的引擎文件不会被删除。':
    'Remove {label} from the list?\n\nEngine files on disk are kept.',
  '已删除 {label} 的安装目录': 'Deleted the install folder of {label}',
  '已从列表移除 {label}': 'Removed {label} from the list',
  '路径不存在': 'Path does not exist',
  '该目录不是 Godot 项目（缺少 project.godot）': 'Not a Godot project (project.godot is missing)',
  '请先在设置里添加项目根目录': 'Add a project root in Settings first',
  '请先在「设置」里添加项目根目录': 'Add a project root in Settings first',
  '项目正在运行，请先关闭编辑器或终止进程': 'The project is running — close the editor or stop the process first',
  '项目已不在列表中': 'The project is no longer in the list',
  '拒绝删除磁盘根目录': 'Refusing to delete a drive root',
  '删除失败（文件可能被编辑器占用）：{error}': 'Delete failed (the editor may hold the files): {error}',
  '项目不存在': 'Project does not exist',
  '项目目录已丢失': 'Project folder is gone',
  '没有可用引擎，请先在「引擎」页安装或添加':
    'No usable engine — install or add one on the Engines page',
  '引擎文件缺失，请重新安装': 'Engine binary is missing — reinstall it',
  '该引擎正在被运行中的项目使用，请先关闭': 'This engine is used by a running project — close it first',
  '该引擎不在 Godot Hub 安装库内，只能从列表移除':
    'This engine is not inside the Godot Hub library — you can only remove it from the list',
  '删除引擎目录失败：{error}': 'Failed to delete the engine folder: {error}',
  '请选择组件库位置': 'Choose a components folder',
  '组件库位置必须是绝对路径': 'The components folder must be an absolute path',
  '该位置不可写：{error}': 'That location is not writable: {error}',
  '选择文件夹': 'Choose a folder',
  '选择 Godot 可执行文件': 'Choose the Godot executable',
  'Godot 可执行文件': 'Godot executable',
  '选择 project.godot': 'Choose project.godot',
  'Godot 项目文件': 'Godot project file',

  // ── 安装引擎弹窗 ───────────────────────────────────────
  '安装引擎': 'Install engine',
  '稳定版': 'Stable',
  '全部': 'All',
  '来源：官方归档页 · 全量': 'Source: official archive · full list',
  '来源：官方归档 + 体积/校验': 'Source: official archive + size/checksum',
  '搜索版本，如 4.5 或 4.7.2': 'Search a version, e.g. 4.5 or 4.7.2',
  '共 {total} 个版本{more}': '{total} version{more}|{total} versions{more}',
  '匹配到 {total} 个版本{more}': '{total} match{more}|{total} matches{more}',
  '，显示前 {shown} 个': '; showing the first {shown}',
  '归档清单覆盖全部历史版本；不含文件体积与 SHA-256，下载时按实际字节数显示。':
    'The archive list covers every historical build; sizes and SHA-256 are unknown and are read from the actual download.',
  '正在读取官方版本清单…': 'Loading the official version list…',
  '清单加载失败': 'Failed to load the list',
  '没有符合条件的版本': 'No version matches those filters',
  '官方版本清单暂时拉不到': 'The official version list is unreachable',
  '换一个通道或变体再试试。': 'Try another channel or variant.',
  '归档页与 GitHub 接口都没拉到数据。可以稍后点「刷新清单」，或检查网络代理。':
    'Neither the archive page nor the GitHub API returned data. Hit "Refresh list" later, or check your proxy.',
  '体积待下载确认': 'size unknown until download',
  '模板已装': 'Templates installed',
  '无模板': 'No templates',
  '已登记 · 文件缺失': 'Registered · file missing',
  '补装模板': 'Install templates',
  '安装': 'Install',
  '同时安装对应导出模板（约 1.1 GB，导出平台必需）':
    'Also install the matching export templates (~1.1 GB, required for exporting)',
  '引擎装到': 'Engines go to',
  '，导出模板直接写入 Godot 编辑器自己的':
    '; export templates are written straight into the Godot editor\u2019s own',
  ' 目录——那一层路径是引擎硬编码的，不可改。':
    ' folder — that path is hard-coded by the engine and cannot be changed.',
  '版本清单以官方归档页为准，缓存 6 小时；断点续传，有 SHA-256 时自动校验。':
    'The list follows the official archive and is cached for 6 hours; downloads resume and verify SHA-256 when available.',

  // ── 新建项目 ───────────────────────────────────────────
  '引擎决定 config/features 与 C# 支持': 'The engine decides config/features and C# support',
  '项目名称': 'Project name',
  '例如 MyGame': 'e.g. MyGame',
  '项目位置': 'Project location',
  '浏览…': 'Browse…',
  '引擎版本': 'Engine version',
  '还没有可用引擎，请先在「引擎」页安装或添加一个。':
    'No usable engine yet — install or add one on the Engines page.',
  '项目模板': 'Project template',
  '空白项目': 'Blank project',
  '只有 project.godot，场景自己搭': 'Just project.godot; build your own scenes',
  '3D 场景': '3D scene',
  'Node3D + Camera3D，可直接按 F6': 'Node3D + Camera3D, ready for F6',
  '2D 场景': '2D scene',
  '渲染方式': 'Renderer',
  '脚本': 'Scripts',
  'C#（写入 [dotnet] 段）': 'C# (writes the [dotnet] section)',
  '需要 .NET 版引擎': 'Requires the .NET engine',
  '创建到': 'Create in',
  '项目名称不能包含 < > : " / \\ | ? *': 'Project names cannot contain < > : " / \\ | ? *',
  '项目名称不能包含 < > : " / \\ | ? * 等字符':
    'Project names cannot contain characters like < > : " / \\ | ? *',
  '不生成场景文件': 'No scene file will be generated',
  '会生成 scenes/main.tscn 并设为主场景': 'Creates scenes/main.tscn as the main scene',
  '创建项目': 'Create project',
  '创建中…': 'Creating…',
  '请填写项目名称': 'Enter a project name',
  '项目位置必须是绝对路径': 'The project location must be an absolute path',
  '请选择用来创建的引擎版本': 'Choose the engine to create the project with',
  '该引擎不是 .NET 版，无法创建 C# 项目': 'This engine is not the .NET build, so C# projects are unavailable',
  '目录已存在且不为空：{path}': 'The folder already exists and is not empty: {path}',
  '项目创建后无法读取 project.godot': 'project.godot could not be read after creation',
  '已创建 {name}': 'Created {name}',

  // ── 下载队列 / 日志面板 ─────────────────────────────────
  '下载队列': 'Downloads',
  '{count} 进行中': '{count} active|{count} active',
  '终止': 'Stop',
  '已退出 {code}': 'Exited {code}',
  '等待引擎输出…': 'Waiting for engine output…',
  '进程已退出（退出码 {code}）': 'Process exited (code {code})',
  '已请求终止进程树': 'Process tree termination requested',
  '进程退出，退出码 {code}': 'Process exited, code {code}',
  '[启动失败] {error}': '[Launch failed] {error}',
  '启动失败': 'launch failed',
  '项目已在运行中（pid {pid}）': 'The project is already running (pid {pid})',
  '引擎无法启动：{error}。请检查引擎文件是否完整':
    'The engine failed to start: {error}. Check that its files are intact',

  // ── 下载 / 安装任务 ─────────────────────────────────────
  '解压并落盘': 'Extracting',
  '解压中': 'Extracting',
  '解压中 {count} 个文件': 'Extracting {count} file|Extracting {count} files',
  '解压导出模板': 'Extracting export templates',
  '校验 SHA-256': 'Verifying SHA-256',
  'SHA-256 校验通过': 'SHA-256 verified',
  '清单无校验值，跳过校验': 'No checksum in the list, skipping verification',
  'SHA-256 校验失败，损坏的残包已删除，请重试':
    'SHA-256 mismatch; the damaged download was removed, please retry',
  '压缩包里没有找到 Godot 可执行文件': 'No Godot executable inside the archive',
  '安装后未找到可执行文件': 'The executable was not found after installation',
  '模板包结构异常：缺少 templates/version.txt':
    'Unexpected template archive: templates/version.txt is missing',
  '导出模板已安装：{version}': 'Export templates installed: {version}',
  '{label} 已安装': '{label} installed',
  '已安装 {version} {flavor}': 'Installed {version} {flavor}',
  '任务已失效': 'The job is no longer valid',
  '任务已失效，请重新安装': 'The job is no longer valid, please install again',
  '暂不支持的组件类型：{kind}': 'Unsupported component kind: {kind}',
  '下载失败：HTTP {status}': 'Download failed: HTTP {status}',
  '下载失败：空响应体': 'Download failed: empty response body',
  '下载请求失败：{error}': 'Download request failed: {error}',
  '配置库不可用': 'Config store unavailable',
  '无法打开压缩包': 'Cannot open the archive',
  '读取压缩项失败': 'Failed to read an archive entry',
  '所有组件源均不可用（检查网络或代理）': 'All component sources failed (check network or proxy)',
  'Android SDK 索引 {status}': 'Android SDK index {status}',
  '归档页 {status}': 'Archive page {status}',
  'Atom 订阅 {status}': 'Atom feed {status}',
  'GitHub API {status}（限流时请稍后重试，或设置 GITHUB_TOKEN）':
    'GitHub API {status} (retry later when rate-limited, or set GITHUB_TOKEN)',
  'Adoptium 未返回可下载的 JDK 包': 'Adoptium returned no downloadable JDK package',
  '导出模板 {version} {flavor}': 'Export templates {version} {flavor}',
  '导出模板 {version} {flavor}{suffix}': 'Export templates {version} {flavor}{suffix}',

  // ── 模块弹窗 ───────────────────────────────────────────
  '管理模块以用于 {version} {flavor}': 'Manage modules for {version} {flavor}',
  '已选': 'Selected',
  '磁盘占用约': 'On disk about',
  '空间不足': 'Not enough space',
  '模块清单加载失败': 'Failed to load the module list',
  '正在读取组件清单…': 'Loading the component list…',
  '下载大小': 'Download',
  '磁盘占用': 'On disk',
  'Android 导出支持': 'Android export support',
  'Android SDK 安装目录': 'Android SDK folder',
  '导出模板（Windows / Linux / macOS / Android / Web 全平台）':
    'Export templates (Windows / Linux / macOS / Android / Web)',
  '官方清单里没有 {version} 的模板包（旧版本需手动放置到 export_templates）':
    'No template package for {version} in the official list (older builds must be placed into export_templates manually)',
  'iOS 导出支持': 'iOS export support',
  '需 macOS + Xcode': 'Needs macOS + Xcode',
  '工具链依赖': 'Toolchain',
  '.NET SDK（C# 编译必需）': '.NET SDK (required for C# builds)',
  '.NET SDK（当前引擎不需要）': '.NET SDK (not needed by this engine)',
  '系统安装': 'Installed system-wide',
  '组件装进 Godot Hub 的统一组件库（纯 ASCII 路径），启动时以环境变量注入，不改系统环境变量；Android SDK 的 license 会预写哈希文件，免得 Gradle 卡在交互式授权。':
    'Components live in the Godot Hub library (plain ASCII paths) and are injected as environment variables at launch, leaving system variables untouched; Android SDK licences are pre-hashed so Gradle never stops for interactive approval.',
  '将安装 {count} 个组件': 'Installing {count} component|Installing {count} components',
  '未选择任何模块': 'No modules selected',
  '从组件库中删除 {label}？该目录下的文件会被移除。':
    'Delete {label} from the component library? Its files will be removed.',
  '复用系统': 'Reusing system',
  'sdkmanager / avdmanager，安装 SDK 包并接受许可':
    'sdkmanager / avdmanager, installs SDK packages and accepts licences',
  'adb / fastboot，设备调试、安装与日志': 'adb / fastboot, device debugging, installs and logs',
  'aapt2 / zipalign / apksigner，打包与签名': 'aapt2 / zipalign / apksigner, packaging and signing',
  'android.jar，Android 编译目标 API': 'android.jar, the Android compile target API',

  // ── 启动参数弹窗 ───────────────────────────────────────
  '命令行参数': 'Command-line arguments',
  '每个启动方式都会追加这些参数；含空格的值用双引号包住，例如':
    'These are appended to every launch mode; quote values containing spaces, e.g.',
  '常用参数': 'Common flags',
  '输出详细日志': 'Verbose output',
  '无窗口（导出 / 服务端）': 'No window (export / server)',
  '显示碰撞形状': 'Show collision shapes',
  '固定帧率（录屏 / 回归）': 'Fixed frame rate (capture / regression)',
  '启动窗口分辨率': 'Window resolution',
  '窗口起始位置': 'Window position',
  '实际命令行（编辑器模式示例）': 'Resulting command line (editor mode example)',
  '…无附加参数': '…no extra arguments',
  '引号没有闭合，先补齐再保存': 'Unclosed quote — close it before saving',
  '当前没有参数': 'No arguments yet',
  '共 {count} 个参数': '{count} argument|{count} arguments',
  '已保存启动参数，下次启动生效': 'Launch arguments saved; they apply on the next launch',
  '已清空启动参数': 'Launch arguments cleared',
  '已启动 {name}': 'Launched {name}',
  '已添加 {name}': 'Added {name}',
  '已从列表移除 {name}，磁盘文件保留': 'Removed {name} from the list; files on disk are kept',
  '已删除 {name}，目录已移入回收站': 'Deleted {name}; the folder is in the recycle bin',
  '删除项目「{name}」及整个目录？\n\n{path}\n\n目录会移入回收站，可用「还原」找回；在 Hub 内无法撤销。':
    'Delete "{name}" and its whole folder?\n\n{path}\n\nThe folder moves to the recycle bin and can be restored from there, but not from the Hub.',
  '从列表中移除「{name}」？\n\n只取消 Godot Hub 的登记，磁盘上的项目文件不会被删除。':
    'Remove "{name}" from the list?\n\nThis only unregisters it in Godot Hub; project files on disk stay.',
  '扫描完成，新增 {added} 个项目，共 {total} 个':
    'Scan finished: {added} added, {total} total',
  '扫描完成，没有新项目（共 {total} 个）': 'Scan finished: nothing new ({total} total)',
  '扫描已取消': 'Scan cancelled',
  '扫描已停止': 'Scan stopped',
  '项目声明 Godot {declared}，但将用 {actual} 打开。\n可能触发全量资源重新导入，确定继续？':
    'The project declares Godot {declared} but will open with {actual}.\nThis may reimport all assets. Continue?',
  '已加入下载队列：{items}': 'Queued for download: {items}',
  '已加入下载队列：{label}': 'Queued for download: {label}',
  '、': ', ',
  '组件库位置没有变化': 'The components folder did not change',
  '已迁移 {size} MB 到 {to}': 'Moved {size} MB to {to}',
  '组件库已切换到 {to}，旧目录保留': 'Components folder switched to {to}; the old folder is kept',
  '迁移 {name} 失败：{error}': 'Failed to move {name}: {error}',

  // ── 设置页 ──────────────────────────────────────────────
  '界面语言': 'Interface language',
  '语言 / Language': 'Language',
  '切换后立即生效，无需重启；首次启动按系统语言自动选择':
    'Applies immediately, no restart; the first launch follows the system language',
  '项目根目录': 'Project roots',
  '还没有配置。添加后「扫描目录」会在这些根目录下递归查找 project.godot。':
    'Nothing configured yet. Once added, "Scan folders" looks for project.godot under these roots.',
  '添加根目录': 'Add root',
  '引擎搜索目录': 'Engine search folders',
  '扫描本机时只检查 Hub 引擎库和这里添加的目录，不会再去扫描下载、桌面、文档等位置；单个引擎也可以直接在「引擎」页用「添加本地 exe / Godot.app」登记。':
    'Scanning checks only the Hub engine library and the folders added here; Downloads, Desktop, Documents and similar locations are no longer scanned automatically. For a single engine, use "Add local exe / Godot.app" on the Engines page.',
  '添加目录': 'Add folder',
  '扫描与启动': 'Scanning and launch',
  '版本不匹配时二次确认': 'Confirm on version mismatch',
  '用错引擎打开会触发全量资源重新导入，建议保持开启':
    'Opening with the wrong engine reimports everything, so keep this on',
  '开启': 'On',
  '已开': 'On',
  '已关': 'Off',
  '关闭窗口时留在托盘': 'Keep running in the tray when closing',
  '点关闭只隐藏窗口，下载与运行中的项目继续；托盘菜单里选「退出」才结束进程':
    'Closing only hides the window; downloads and running projects continue. Choose "Quit" in the tray menu to exit.',
  '组件库位置': 'Components folder',
  'Hub 组件目录': 'Hub components folder',
  '{dir} · 当前占用 {size}': '{dir} · using {size}',
  '更改位置': 'Change location',
  '这里只存放 Hub 代下载的 Android 构建工具（JDK 17 / Android SDK / Gradle）。Windows / macOS / Web / iOS 导出不需要额外组件；Godot 引擎在「引擎」页管理，导出模板在 Godot 配置目录，都不在这里。':
    'Holds only the Android build tools downloaded by the Hub (JDK 17 / Android SDK / Gradle). Windows / macOS / Web / iOS exports need no extra components; Godot engines are managed on the Engines page, and export templates live in the Godot config folder, so neither is stored here.',
  '把现有组件（{size}）一起迁移到新位置？\n\n确定：复制到新位置并删除旧内容\n取消：只改位置，旧组件留在 {dir}':
    'Move the existing components ({size}) to the new location?\n\nOK: copy them over and delete the old ones\nCancel: only change the path, leaving them in {dir}',
  '数据位置': 'Data locations',
  '恢复默认': 'Restore default',
  '配置与索引': 'Config and index',
  '引擎安装库': 'Engine library',
  'Godot 配置目录（导出模板写入处）': 'Godot config folder (where export templates go)',
  '将把配置与索引（godothub.json、图标与下载缓存）迁移到 {path}，原目录内容会被删除；请先等待下载任务结束。继续？':
    'Move the config and index (godothub.json, icons and download cache) to {path}? The old folder contents will be removed. Wait for downloads to finish first. Continue?',
  '恢复默认数据目录？会把配置与索引迁回默认位置。':
    'Restore the default data folder? Config and index will be moved back to the default location.',
  '把现有引擎一起迁移到新位置？\n\n确定：复制到新位置并删除旧文件\n取消：只改位置，旧引擎留在原处':
    'Move existing engines to the new location?\n\nOK: copy them over and delete the old files\nCancel: only change the path and leave old engines where they are',
  '恢复默认引擎安装库？现有引擎会一起迁回默认位置。':
    'Restore the default engine library? Existing engines will be moved back to the default location.',
  '将把 Godot 配置目录（导出模板与编辑器设置）迁移到 {path}，并在默认位置建立目录链接；请先关闭正在运行的 Godot 编辑器。继续？':
    'Move the Godot config folder (export templates and editor settings) to {path} and create a directory link at the default location? Close any running Godot editor first. Continue?',
  '恢复 Godot 默认配置目录？会把数据迁回默认位置并移除目录链接。':
    'Restore the default Godot config folder? Data will be moved back and the directory link removed.',
  '数据目录没有变化': 'Data folder unchanged',
  '已迁移 {size} 到 {to}': 'Moved {size} to {to}',
  '引擎安装库位置没有变化': 'Engine library location unchanged',
  '引擎安装库已切换到 {to}，旧引擎留在原处':
    'Engine library switched to {to}; existing engines were left in place',
  'Godot 配置目录没有变化': 'Godot config folder unchanged',
  'Godot 配置目录已恢复默认（{to}）': 'Godot config folder restored to default ({to})',
  'Godot 配置目录已切换到 {to}': 'Godot config folder switched to {to}',
  '位置必须是绝对路径': 'The location must be an absolute path',
  '请选择数据目录': 'Choose a data folder',
  '请先等待或取消正在进行的下载任务，再更改数据目录':
    'Wait for or cancel active download jobs before changing the data folder',
  '新位置不能位于旧目录内部（或反过来）':
    'The new location cannot be inside the old folder (or vice versa)',
  '目标目录必须为空，请换一个空文件夹':
    'The target folder must be empty; choose an empty folder',
  '请选择引擎安装库位置': 'Choose an engine library folder',
  '请先等待或取消正在进行的下载任务，再更改引擎安装库':
    'Wait for or cancel active download jobs before changing the engine library',
  '请选择 Godot 配置目录': 'Choose a Godot config folder',
  '新位置不能位于 Godot 默认配置目录内部（或反过来）':
    'The new location cannot be inside the default Godot config folder (or vice versa)',
  '备份原 Godot 配置目录失败：{error}': 'Failed to back up the original Godot config folder: {error}',
  '创建目录链接失败：{error}': 'Failed to create the directory link: {error}',
  '默认配置目录非空，无法自动迁回；请把文件手动移回默认目录':
    'The default config folder is not empty, so it cannot be restored automatically; move the files back manually',
  '数据目录必须是绝对路径': 'The data folder must be an absolute path',
  '软件更新': 'Software update',
  '当前版本 v{version}': 'Current version v{version}',
  'GitHub 上有新版本 v{version}': 'New version v{version} is available on GitHub',
  '已是最新版本': 'You are up to date',
  'GitHub 上暂时没有公开版本': 'No public release on GitHub yet',
  '启动时自动检查 GitHub Releases；发现新版本会在顶部提示':
    'Checks GitHub Releases on startup; a banner appears at the top when a new version is available',
  '检查更新': 'Check for updates',
  '前往下载': 'Download',
  '忽略': 'Dismiss',
  '发现新版本 v{version}': 'New version v{version} is available',
  '检查更新失败：{error}': 'Update check failed: {error}',
  '仅支持 https 链接': 'Only https links are supported',

  // ── 工具链页 ───────────────────────────────────────────
  '正在检查环境…': 'Checking the environment…',
  '打开 Godot 配置目录': 'Open the Godot config folder',
  '正在扫描本机…': 'Scanning this PC…',
  '数据来自本机实测': 'Data measured on this PC',
  '补齐当前缺失': 'Fill in what is missing',
  '准备清单…': 'Preparing the list…',
  '不适用': 'Not applicable',
  '不支持': 'Unsupported',
  '缺 {count}': '{count} missing',
  '.exe / .pck，没有平台专属组件，只要有导出模板':
    '.exe / .pck — no platform-specific components, only export templates',
  'APK / AAB，需要 JDK 17 + Android SDK + 导出模板':
    'APK / AAB — needs JDK 17 + Android SDK + export templates',
  'IPA，需要 macOS 与 Xcode，Windows 上无法出包':
    'IPA — needs macOS and Xcode; cannot be built on Windows',
  '.app / .dmg / .pck，没有平台专属组件，只要有导出模板':
    '.app / .dmg / .pck — no platform-specific components, only export templates',
  'IPA，需要 Xcode；导出模板与其它平台共用，Xcode 需从 App Store 手动安装':
    'IPA — needs Xcode; export templates are shared with other platforms, and Xcode must be installed from the App Store',
  'Xcode 需从 App Store 手动安装': 'Xcode must be installed manually from the App Store',
  'HTML5，没有平台专属组件，只要有导出模板': 'HTML5 — no platform-specific components, only export templates',
  '全平台共用：导出模板': 'Shared by all platforms: export templates',
  '套': 'sets',
  '缺': 'missing',
  '与已装引擎一一对应': 'one per installed engine',
  '下载缺失模板': 'Download missing templates',
  'Godot 编辑器设置': 'Godot editor settings',
  '没有引擎': 'No engines',
  '还没有引擎': 'No engines yet',
  '先在「引擎」页装一个版本，才知道要查看 / 写入哪几份设置':
    'Install a version on the Engines page to see which settings files to inspect or write',
  'SDK {sdk} / JDK {jdk}': 'SDK {sdk} / JDK {jdk}',
  '未装该引擎': 'Engine not installed',
  '本机没有 {version} 的引擎，这份设置现在不起作用；将来装回 {version} 就会读到它 · SDK {sdk}':
    'There is no {version} engine on this machine, so this settings file has no effect; it will be read again once {version} is installed · SDK {sdk}',
  '写入全部引擎版本': 'Write to all engine versions',
  '把 {sdk} 与 {jdk} 写进上面这些文件；只改这两个键，其它设置原样保留':
    'Write {sdk} and {jdk} into the files above; only these two keys change, everything else stays',
  '（未找到 SDK）': '(SDK not found)',
  'JDK 17（未找到）': 'JDK 17 (not found)',
  '{count} 个版本': '{count} version|{count} versions',
  'C# 引擎通用': 'used by all C# engines',
  '{path} · mono 引擎的编译与打包；.NET SDK 需自行安装，Hub 不代装':
    '{path} · builds and packages mono engines; the .NET SDK must be installed manually',
  'C# 项目需要 .NET 8+ SDK，需自行安装（Hub 不代装）':
    'C# projects need a .NET 8+ SDK, installed manually (the Hub does not do it)',
  '{version} · 可用': '{version} · available',
  '缺 17': 'JDK 17 missing',
  '设置里为空时的回退': 'Fallback when the setting is empty',
  '4.x 可用': 'works with 4.x',
  'Godot 4 用不了': 'unusable with Godot 4',
  '4.x 必需': 'required for 4.x',
  'Android 导出必需（Temurin / OpenJDK 17），装到 Hub 组件库后可直接写入编辑器设置':
    'Required for Android export (Temurin / OpenJDK 17); once in the Hub library it can be written to the editor settings',
  '清单里没有 JDK，请稍后重试': 'No JDK in the list, try again later',
  '下载 JDK': 'Download JDK',
  'Godot 使用的根': 'Root used by Godot',
  '{from} · build-tools {build} / platforms {platforms}': '{from} · build-tools {build} / platforms {platforms}',
  '{path} · 判定和写入都以这一个根为准（Godot 只支持一个 SDK 路径）':
    '{path} · checks and writes all use this root (Godot supports a single SDK path)',
  'sdkmanager 所在目录': 'where sdkmanager lives',
  '清单里没有 cmdline-tools，请检查网络或稍后重试':
    'No cmdline-tools in the list; check the network or retry later',
  '清单里没有 platform-tools，请检查网络或稍后重试':
    'No platform-tools in the list; check the network or retry later',
  '目标 API': 'target API',
  'build-tools · 添加版本': 'build-tools · add version',
  '下载会装进 Hub 组件库（{dir}{sep}android-sdk）；装完想让 Godot 用上，需要在下面把它设为使用的根':
    'Downloads land in the Hub library ({dir}{sep}android-sdk); to have Godot use them, set that root below',
  'platforms · 添加版本': 'platforms · add version',
  '装哪个 API 级别取决于项目 targetSdk，Godot 4 默认对着 android-34 附近的版本':
    'Which API level you need depends on the project targetSdk; Godot 4 defaults to around android-34',
  '其它 SDK 根': 'Other SDK roots',
  'Godot 不会用': 'Godot will not use it',
  'Hub 组件库': 'Hub library',
  'build-tools {build} / platforms {platforms}': 'build-tools {build} / platforms {platforms}',
  '设为使用的根': 'Use this root',
  '组件库 {count} 个': '{count} in the library',
  'wrapper 缓存 {count} 个': '{count} in the wrapper cache',
  '系统已装': 'installed system-wide',
  '本机没有': 'not found',
  'wrapper 缓存': 'wrapper cache',
  '项目 wrapper 用': 'used by project wrappers',
  '{path} · android/build 的 gradlew 会自动用它，不用另装':
    '{path} · gradlew from android/build picks it up automatically, no extra install',
  '环境变量': 'environment variable',
  'PATH 上的 gradle': 'gradle on PATH',
  '本机既没有缓存的 wrapper 发行版，也没有 GRADLE_HOME / PATH 上的 gradle；首次跑 android/build 时会自动下载':
    'No cached wrapper distribution, no GRADLE_HOME and no gradle on PATH; the first android/build downloads one automatically',
  '清单里没有 Gradle，请稍后重试': 'No Gradle in the list, try again later',
  '下载 Gradle': 'Download Gradle',
  'iOS 工具链（macOS 端）': 'iOS toolchain (on macOS)',
  'Windows 上没有对应组件': 'no such components on Windows',
  '需要 macOS': 'needs macOS',
  'iOS 出包由 Xcode 完成，Windows 上装不了，也不需要 Android 的 JDK / SDK':
    'iOS builds are done by Xcode and cannot be set up on Windows, which also needs no Android JDK / SDK',
  'iOS 导出模板': 'iOS export templates',
  '随模板包': 'bundled with templates',
  '需与引擎版本一致': 'must match the engine version',
  'macOS 机器上装同版本引擎的导出模板即可，模板包里已包含 iOS 目标':
    'Install the matching export templates with the same engine version on macOS; the package already includes the iOS target',
  'Xcode 已就绪': 'Xcode ready',
  '缺 Xcode': 'Xcode missing',
  '需要安装': 'needs install',
  '{path} · iOS 出包由 Xcode 完成': '{path} · iOS builds are produced by Xcode',
  '请从 App Store 安装 Xcode 并首次打开完成组件安装':
    'Install Xcode from the App Store and open it once to finish installing its components',
  '装同版本引擎的导出模板即可，模板包里已包含 iOS 目标':
    'Install the export templates matching the engine version; the package already includes the iOS target',
  'iOS 出包依赖 Xcode：Xcode 需从 App Store 手动安装；导出模板与其它平台共用，缺哪套就在上面的提示条里补。':
    'iOS builds rely on Xcode: install Xcode manually from the App Store; export templates are shared with other platforms and can be added from the notice above.',
  '签名证书 / 描述文件': 'Signing certificate / provisioning profile',
  'Apple 开发者账号': 'Apple developer account',
  '真机 / 上架': 'device / App Store',
  'debug 包可用自动签名，release 需要 p12 + provisioning profile':
    'Debug builds can use automatic signing; release builds need a p12 plus a provisioning profile',
  '{total} 套 · {tail}': '{total} installed · {tail}',
  '缺 {count} 套': '{count} missing',
  '齐全': 'all present',
  '本机还没有引擎': 'No engines on this machine',
  '先在「引擎」页装一个版本，这里会按版本列出模板状态':
    'Install a version on the Engines page; template status is listed per version here',
  '缺模板': 'Templates missing',
  '缺这套模板，这个版本的引擎导不出任何平台':
    'Without this template set the engine cannot export to any platform',
  '清单里没有 {version} {flavor} 的模板包': 'No template package for {version} {flavor} in the list',
  '下载模板': 'Download templates',
  '本机无对应引擎': 'No matching engine',
  '运行环境': 'Runtime environment',
  '用于项目行展示分支与改动状态': 'Used by project rows to show branch and modified state',
  '组件库': 'Components',
  '可用磁盘': 'Free disk',
  'Godot 配置目录': 'Godot config folder',
  'iOS 相关组件只能装在 macOS 上，这一页在 Windows 只做说明；Android 的 JDK / SDK 与它无关。':
    'iOS components can only be installed on macOS; this tab is informational on Windows. The Android JDK / SDK is unrelated.',
  'iOS 组件只能在 macOS 上安装': 'iOS components can only be installed on macOS',
  '非法的版本号': 'Invalid version',
  '非法的下载地址': 'Invalid download URL',
  '缺少组件版本': 'Component version is missing',
  '未知组件类型': 'Unknown component kind',
  '系统 SDK': 'System SDK',
  '; 由 Godot Hub 创建，之后请用编辑器修改。':
    '; Created by Godot Hub — edit it in the editor from now on.',
  '「补齐当前缺失」按依赖顺序（JDK → cmdline-tools → platform-tools → build-tools → platforms → 导出模板 → Gradle）一起入队，装进统一组件库并预写 license。「写入」才会真正改 Godot 的设置文件；Godot 只认一个 SDK 根，多个根并存时用「设为使用的根」切换。':
    '"Fill in what is missing" queues everything in dependency order (JDK → cmdline-tools → platform-tools → build-tools → platforms → export templates → Gradle) into the shared library with pre-written licences. Only "Write" touches Godot\u2019s settings files; Godot recognises a single SDK root, so switch with "Use this root" when several exist.',
  '当前平台没有专属组件，只依赖导出模板：一套模板对应一个引擎版本，缺哪套补哪套。':
    'This platform has no dedicated components and only needs export templates: one set per engine version, install what is missing.',

  // ── 工具链：写入 / 缺失清单 ─────────────────────────────
  '（空）': '(empty)',
  '{path}（目录不存在）': '{path} (folder missing)',
  '{path} · 设置里为空时 Godot 取它': '{path} · Godot uses it when the setting is empty',
  'PATH 上的 {version}': '{version} on PATH',
  '{path} · 设置和 JAVA_HOME 都空时回落到这里':
    '{path} · the last fallback when both the setting and JAVA_HOME are empty',
  '{path} · 设置和 JAVA_HOME 都空时回落到这里，而 Godot 4 需要 JDK 17，用它构建会失败':
    '{path} · the last fallback when both the setting and JAVA_HOME are empty, but Godot 4 needs JDK 17 and builds will fail with it',
  '未找到': 'not found',
  '设置为空、JAVA_HOME 为空、PATH 上也没有 java':
    'The setting is empty, JAVA_HOME is empty and there is no java on PATH',
  '模板 {version} {flavor}': 'templates {version} {flavor}',
  '清单里暂时没有：{items}，其余照常补装':
    'Not in the list yet: {items}; the rest will be installed',
  '没有需要补装的组件': 'Nothing needs installing',
  '磁盘空间不足：这批组件约需 {need}，当前可用 {free}':
    'Not enough disk space: these components need about {need}, {free} available',
  '将补装 {count} 个组件：\n\n{list}\n\n下载约 {download}，占用约 {disk}。':
    'Installing {count} component:\n\n{list}\n\nAbout {download} to download, {disk} on disk.|Installing {count} components:\n\n{list}\n\nAbout {download} to download, {disk} on disk.',
  '没有可写入的路径': 'No path to write',
  '已写入 {label}（{count} 份设置，新建 {created} 份），重开 Godot 生效':
    'Wrote {label} into {count} settings file ({created} created) — restart Godot to apply.|Wrote {label} into {count} settings files ({created} created) — restart Godot to apply.',
  '已写入 {label}（{count} 份设置），重开 Godot 生效':
    'Wrote {label} into {count} settings file — restart Godot to apply.|Wrote {label} into {count} settings files — restart Godot to apply.',
  '还没有登记引擎，先装一个版本，才知道要写哪份 editor_settings':
    'No engines registered yet; install a version to know which editor_settings to write',
  'Android SDK 和 JDK 17 都还没找到，没有可写入的路径':
    'Neither the Android SDK nor JDK 17 was found, so there is nothing to write',
  '将写入以下路径：\n\n· Android SDK：{sdk}\n· JDK：{jdk}\n\n目标文件：{files}\n\n{warn}写入前请先关闭 Godot，否则它退出时会把这些项写回去。':
    'These paths will be written:\n\n· Android SDK: {sdk}\n· JDK: {jdk}\n\nTarget files: {files}\n\n{warn}Close Godot first, otherwise it writes these keys back on exit.',
  '（未找到，跳过）': '(not found, skipped)',
  '注意：其中有版本已经配过别的路径（可能是你自己在 Godot 里设的），会被覆盖成上面这两个。\n\n':
    'Note: some versions already point elsewhere (possibly set by you in Godot) and will be overwritten with the two paths above.\n\n',
  '全部引擎版本': 'all engine versions',
  'Android SDK 根': 'the Android SDK root',
  '只写 editor_settings-{minor}.tres：\n\n· Android SDK：{sdk}\n· JDK：{jdk}\n\n写入前请先关闭 Godot。':
    'Writing only editor_settings-{minor}.tres:\n\n· Android SDK: {sdk}\n· JDK: {jdk}\n\nClose Godot first.',
  '把上面这些 editor_settings 的 android_sdk_path 改成：\n\n{root}\n\n写入前请先关闭 Godot。':
    'Change android_sdk_path in the editor_settings above to:\n\n{root}\n\nClose Godot first.',
  '{count} 个可选': '{count} available|{count} available',
  '暂无清单': 'no list yet',

  // ── 设置 / 环境 / 其它 ─────────────────────────────────
  '还没有登记任何引擎版本，无法确定要写哪份设置':
    'No engine versions registered, so the target settings file is unknown',
  // ── 托盘 ────────────────────────────────────────────────
  '显示主窗口': 'Show main window',
  '最近项目': 'Recent projects',
  '退出': 'Quit'
}

export const translate = (locale: Locale, source: string, values?: Values): string => {
  let text = source
  if (locale === 'en-US') {
    const entry = EN[source]
    if (entry !== undefined) {
      const count = values?.count
      if (entry.includes('|') && typeof count === 'number') {
        const [one, other] = entry.split('|')
        text = count === 1 ? one : other
      } else {
        text = entry
      }
    }
  }
  if (values) {
    for (const [key, value] of Object.entries(values)) {
      text = text.split(`{${key}}`).join(String(value))
    }
  }
  return text
}

export const makeT =
  (locale: Locale): T =>
  (source, values) =>
    translate(locale, source, values)
