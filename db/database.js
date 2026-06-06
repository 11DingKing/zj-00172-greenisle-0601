const Database = require("better-sqlite3");
const path = require("path");

const dbPath = path.join(__dirname, "..", "greenisle.db");
const db = new Database(dbPath);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS areas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    slope_aspect TEXT NOT NULL,
    soil_condition TEXT NOT NULL,
    suitable_species TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS restoration_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    area_id INTEGER NOT NULL,
    tree_species TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    plant_date TEXT NOT NULL,
    maintenance_team TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '进行中',
    parent_task_id INTEGER,
    is_replant INTEGER NOT NULL DEFAULT 0,
    survival_threshold REAL NOT NULL DEFAULT 85,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (area_id) REFERENCES areas(id),
    FOREIGN KEY (parent_task_id) REFERENCES restoration_tasks(id)
  );

  CREATE TABLE IF NOT EXISTS survival_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL,
    observation_date TEXT NOT NULL,
    survival_rate REAL NOT NULL,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (task_id) REFERENCES restoration_tasks(id)
  );

  CREATE TABLE IF NOT EXISTS maintenance_operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    area_id INTEGER NOT NULL,
    operation_type TEXT NOT NULL,
    labor_count INTEGER NOT NULL DEFAULT 0,
    materials TEXT,
    operation_date TEXT NOT NULL,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (area_id) REFERENCES areas(id)
  );

  CREATE TABLE IF NOT EXISTS typhoon_damages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    area_id INTEGER NOT NULL,
    typhoon_name TEXT NOT NULL,
    damage_type TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    damage_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '待处理',
    replant_task_id INTEGER,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (area_id) REFERENCES areas(id),
    FOREIGN KEY (replant_task_id) REFERENCES restoration_tasks(id)
  );
`);

const areaCount = db.prepare("SELECT COUNT(*) as c FROM areas").get().c;
if (areaCount === 0) {
  const insertArea = db.prepare(
    "INSERT INTO areas (name, slope_aspect, soil_condition, suitable_species) VALUES (?, ?, ?, ?)",
  );
  const areas = [
    [
      "东岬坡片区",
      "东南坡",
      "砂质壤土，排水良好，土层较薄",
      "木麻黄、台湾相思、厚藤",
    ],
    [
      "西湾岭片区",
      "西南坡",
      "红壤土，肥力中等，保水性一般",
      "湿地松、大叶相思、野牡丹",
    ],
    ["北屿背风区", "北坡", "滨海盐土，含盐量较高", "秋茄、白骨壤、桐花树"],
    [
      "南滩风口带",
      "南坡",
      "风沙土，有机质缺乏，风蚀严重",
      "木麻黄、海滨木槿、单叶蔓荆",
    ],
    [
      "中脊台地",
      "东坡",
      "砖红壤性红壤，土层深厚，肥力较好",
      "樟树、榕树、山乌桕",
    ],
    [
      "东南岬角",
      "东南坡",
      "砾质土，石块较多，保水差",
      "仙人掌、龙舌兰、土沉香",
    ],
    ["西北谷地盘", "西北坡", "冲积土，水分条件好", "水翁、蒲桃、黄槿"],
    ["东北丘陵", "东北坡", "山地红壤，微酸", "马尾松、黧蒴栲、岭南酸枣"],
  ];
  const areaIds = [];
  const tx = db.transaction(() => {
    for (const a of areas) {
      const info = insertArea.run(...a);
      areaIds.push(info.lastInsertRowid);
    }
  });
  tx();

  const insertTask = db.prepare(
    "INSERT INTO restoration_tasks (area_id, tree_species, quantity, plant_date, maintenance_team, status, parent_task_id, is_replant, survival_threshold) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const teams = ["海鹰养护队", "绿岛先锋队", "长青作业组", "蓝海守护队"];
  const statuses = ["进行中", "观测中", "已完成"];
  const tasksData = [
    [0, "木麻黄", 2000, "2025-03-15", 0, 2, null, 0],
    [0, "台湾相思", 800, "2025-09-20", 1, 1, null, 0],
    [1, "湿地松", 1500, "2025-04-10", 0, 2, null, 0],
    [1, "湿地松", 300, "2025-11-05", 2, 1, 3, 1],
    [2, "秋茄", 1200, "2026-01-18", 3, 1, null, 0],
    [3, "木麻黄", 3000, "2026-02-28", 0, 0, null, 0],
    [3, "海滨木槿", 500, "2026-03-12", 1, 0, null, 0],
    [4, "樟树", 600, "2025-05-22", 2, 2, null, 0],
    [4, "榕树", 400, "2025-07-08", 3, 1, null, 0],
    [5, "土沉香", 350, "2026-04-01", 1, 0, null, 0],
    [6, "黄槿", 900, "2025-06-15", 0, 2, null, 0],
    [6, "水翁", 200, "2025-12-10", 2, 1, 11, 1],
    [7, "马尾松", 1800, "2025-08-20", 3, 1, null, 0],
    [7, "黧蒴栲", 700, "2026-03-25", 0, 0, null, 0],
  ];
  const taskIds = [];
  const tx2 = db.transaction(() => {
    for (const t of tasksData) {
      const parentId =
        t[5] === 2 || t[6] === null ? null : t[6] ? taskIds[t[6] - 1] : null;
      const info = insertTask.run(
        areaIds[t[0]],
        t[1],
        t[2],
        t[3],
        teams[t[4]],
        statuses[t[5]],
        parentId,
        t[7],
        85,
      );
      taskIds.push(info.lastInsertRowid);
    }
  });
  tx2();

  const insertObs = db.prepare(
    "INSERT INTO survival_observations (task_id, observation_date, survival_rate, notes) VALUES (?, ?, ?, ?)",
  );
  const observations = [
    [1, "2025-04-15", 96, "首月发芽情况良好"],
    [1, "2025-05-15", 94, ""],
    [1, "2025-06-15", 92, "部分受虫害，已防治"],
    [1, "2025-07-15", 91, ""],
    [1, "2025-08-15", 90, "稳定成活"],
    [1, "2025-09-15", 89, "通过观测期"],
    [2, "2025-10-20", 88, ""],
    [2, "2025-11-20", 86, ""],
    [2, "2025-12-20", 84, "略低于阈值，加强浇灌"],
    [2, "2026-01-20", 83, ""],
    [2, "2026-02-20", 82, "连续低于阈值，已触发补植评估"],
    [2, "2026-03-20", 85, "补植后回升"],
    [2, "2026-04-20", 87, ""],
    [2, "2026-05-20", 88, ""],
    [3, "2025-05-10", 90, ""],
    [3, "2025-06-10", 87, ""],
    [3, "2025-07-10", 84, "干旱影响"],
    [3, "2025-08-10", 82, "连续低于阈值，启动补植"],
    [3, "2025-09-10", 86, "补植生效"],
    [3, "2025-10-10", 89, ""],
    [4, "2025-12-05", 92, ""],
    [4, "2026-01-05", 90, ""],
    [4, "2026-02-05", 89, ""],
    [4, "2026-03-05", 91, ""],
    [4, "2026-04-05", 92, ""],
    [4, "2026-05-05", 93, ""],
    [5, "2026-02-18", 94, "红树类成活率高"],
    [5, "2026-03-18", 93, ""],
    [5, "2026-04-18", 92, ""],
    [5, "2026-05-18", 91, ""],
    [8, "2025-06-22", 95, ""],
    [8, "2025-07-22", 94, ""],
    [8, "2025-08-22", 93, ""],
    [8, "2025-09-22", 92, ""],
    [9, "2025-08-08", 89, ""],
    [9, "2025-09-08", 87, ""],
    [9, "2025-10-08", 85, ""],
    [9, "2025-11-08", 86, ""],
    [9, "2025-12-08", 88, ""],
    [9, "2026-01-08", 89, ""],
    [9, "2026-02-08", 90, ""],
    [9, "2026-03-08", 91, ""],
    [9, "2026-04-08", 92, ""],
    [9, "2026-05-08", 93, ""],
    [11, "2025-07-15", 91, ""],
    [11, "2025-08-15", 88, ""],
    [11, "2025-09-15", 84, "水涝影响"],
    [11, "2025-10-15", 82, "连续低于阈值，安排补植"],
    [11, "2025-11-15", 87, "补植见效"],
    [12, "2026-01-10", 93, ""],
    [12, "2026-02-10", 91, ""],
    [12, "2026-03-10", 92, ""],
    [12, "2026-04-10", 94, ""],
    [12, "2026-05-10", 95, ""],
    [13, "2025-09-20", 87, ""],
    [13, "2025-10-20", 85, ""],
    [13, "2025-11-20", 84, ""],
    [13, "2025-12-20", 83, "连续偏低，密切观察"],
    [13, "2026-01-20", 85, ""],
    [13, "2026-02-20", 86, ""],
    [13, "2026-03-20", 87, ""],
    [13, "2026-04-20", 88, ""],
    [13, "2026-05-20", 89, ""],
  ];
  const tx3 = db.transaction(() => {
    for (const o of observations) {
      insertObs.run(taskIds[o[0] - 1], o[1], o[2], o[3]);
    }
  });
  tx3();

  const insertOp = db.prepare(
    "INSERT INTO maintenance_operations (area_id, operation_type, labor_count, materials, operation_date, notes) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const ops = [
    [1, "浇灌", 4, "洒水车2台", "2026-04-02", "持续干旱"],
    [1, "施肥", 3, "复合肥80kg", "2026-04-18", ""],
    [1, "除草", 5, "除草剂10L", "2026-05-05", ""],
    [2, "病虫害防治", 3, "杀虫剂15L", "2026-03-22", "松梢螟"],
    [2, "浇灌", 3, "洒水车1台", "2026-04-10", ""],
    [2, "施肥", 2, "有机肥50kg", "2026-05-01", ""],
    [3, "病虫害防治", 2, "生物制剂8L", "2026-04-05", "红树林蟹害"],
    [3, "除草", 4, "人工", "2026-05-12", "清理互花米草"],
    [4, "浇灌", 6, "洒水车3台", "2026-03-28", "风口蒸发快"],
    [4, "施肥", 4, "缓释肥120kg", "2026-04-25", ""],
    [4, "病虫害防治", 3, "杀菌剂12L", "2026-05-08", "立枯病"],
    [4, "除草", 5, "人工+除草剂", "2026-05-20", ""],
    [5, "施肥", 2, "复合肥60kg", "2026-04-15", ""],
    [5, "除草", 3, "人工", "2026-05-02", ""],
    [7, "浇灌", 3, "洒水车1台", "2026-04-08", ""],
    [7, "施肥", 2, "有机肥40kg", "2026-04-30", ""],
    [7, "病虫害防治", 2, "杀虫剂6L", "2026-05-15", ""],
    [7, "除草", 3, "人工", "2026-05-25", ""],
    [8, "浇灌", 2, "洒水车1台", "2026-03-15", ""],
    [8, "施肥", 3, "复合肥70kg", "2026-04-20", ""],
  ];
  const tx4 = db.transaction(() => {
    for (const op of ops) {
      insertOp.run(areaIds[op[0] - 1], op[1], op[2], op[3], op[4], op[5]);
    }
  });
  tx4();

  const insertDamage = db.prepare(
    "INSERT INTO typhoon_damages (area_id, typhoon_name, damage_type, quantity, damage_date, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const damages = [
    [1, "2025年台风海燕", "倒伏", 45, "2025-09-18", "已复栽", "迎风面倒伏严重"],
    [1, "2025年台风海燕", "枯死", 18, "2025-09-18", "已清理", ""],
    [3, "2025年台风海燕", "倒伏", 22, "2025-09-18", "已清理", "潮水浸泡"],
    [4, "2025年台风海燕", "倒伏", 78, "2025-09-18", "已复栽", "风口受损最严重"],
    [4, "2025年台风海燕", "枯死", 35, "2025-09-18", "已清理", ""],
    [6, "2025年台风海燕", "倒伏", 12, "2025-09-18", "已复栽", ""],
    [8, "2025年台风海燕", "倒伏", 30, "2025-09-18", "已清理", ""],
  ];
  const tx5 = db.transaction(() => {
    for (const d of damages) {
      insertDamage.run(areaIds[d[0] - 1], d[1], d[2], d[3], d[4], d[5], d[6]);
    }
  });
  tx5();
}

module.exports = db;
