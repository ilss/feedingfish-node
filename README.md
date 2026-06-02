# 鱼缸日历

一个无额外依赖的 Node.js 鱼缸喂食/换水日历。前端提供月历视图，后端把记录保存为 Markdown 表格，方便直接查看和备份。

## 功能

- 按日期记录鱼缸状态。
- 支持每个鱼缸标记“换水”和“喂食”。
- 支持在设置中新增、删除、重命名鱼缸。
- 首页右上角提供“清空”按钮，确认后只保留今天所在月份的数据，删除其他月份旧数据。
- 数据保存在 `data/records.md`，鱼缸配置保存在 `data/tanks.json`。

## 环境要求

- Node.js 16 或更高版本。
- 不需要安装 npm 依赖。

## 本地运行

```bash
npm start
```

默认访问地址：

```text
http://127.0.0.1:8961
```

可以通过环境变量调整监听地址和端口：

```bash
HOST=0.0.0.0 PORT=8961 npm start
```

## 数据文件

项目启动时会自动创建缺失的数据文件：

- `data/records.md`：日历记录，格式为 Markdown 表格。
- `data/tanks.json`：鱼缸选项列表。

测试或临时运行时可以用 `WEIYU_DATA_DIR` 指定独立数据目录：

```bash
WEIYU_DATA_DIR=/tmp/weiyu-data npm start
```

## API

```text
GET    /api/tanks
PUT    /api/tanks
GET    /api/records?month=YYYY-MM
PUT    /api/records
DELETE /api/records/:date
DELETE /api/records?keepMonth=YYYY-MM
```

`DELETE /api/records?keepMonth=YYYY-MM` 会保留指定月份的数据，删除其他月份记录。首页“清空”按钮会传入今天所在月份，例如 2026-06-02 点击时会保留 `2026-06`。

## 测试

```bash
npm test
```

测试会启动一个临时本地服务，并使用临时数据目录验证旧数据清理接口。

## NAS 脚本

项目包含两个简单部署脚本：

```bash
scripts/nas-start.sh
scripts/nas-stop.sh
```

启动脚本会在项目根目录生成 `weiyu.pid` 和 `weiyu.log`，这些运行产物已在 `.gitignore` 中忽略。
