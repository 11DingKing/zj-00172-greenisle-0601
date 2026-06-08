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

  CREATE TABLE IF NOT EXISTS materials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'kg',
    spec TEXT,
    safety_stock REAL NOT NULL DEFAULT 0,
    current_stock REAL NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS stock_in (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    material_id INTEGER NOT NULL,
    quantity REAL NOT NULL,
    unit_price REAL,
    supplier TEXT,
    in_date TEXT NOT NULL,
    operator TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (material_id) REFERENCES materials(id)
  );

  CREATE TABLE IF NOT EXISTS stock_out (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    material_id INTEGER NOT NULL,
    quantity REAL NOT NULL,
    out_type TEXT NOT NULL,
    operation_id INTEGER,
    task_id INTEGER,
    area_id INTEGER,
    out_date TEXT NOT NULL,
    operator TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (material_id) REFERENCES materials(id),
    FOREIGN KEY (operation_id) REFERENCES maintenance_operations(id),
    FOREIGN KEY (task_id) REFERENCES restoration_tasks(id),
    FOREIGN KEY (area_id) REFERENCES areas(id)
  );

  CREATE TABLE IF NOT EXISTS area_neighbors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    area_id INTEGER NOT NULL,
    neighbor_area_id INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (area_id) REFERENCES areas(id),
    FOREIGN KEY (neighbor_area_id) REFERENCES areas(id),
    UNIQUE(area_id, neighbor_area_id)
  );

  CREATE TABLE IF NOT EXISTS pest_disease_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    area_id INTEGER NOT NULL,
    category TEXT NOT NULL,
    species_name TEXT NOT NULL,
    hazard_level TEXT NOT NULL,
    discoverer TEXT NOT NULL,
    discover_date TEXT NOT NULL,
    affected_area REAL DEFAULT 0,
    description TEXT,
    epidemic_id INTEGER,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (area_id) REFERENCES areas(id),
    FOREIGN KEY (epidemic_id) REFERENCES epidemic_events(id)
  );

  CREATE TABLE IF NOT EXISTS epidemic_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_record_id INTEGER NOT NULL,
    area_id INTEGER NOT NULL,
    pest_category TEXT NOT NULL,
    species_name TEXT NOT NULL,
    hazard_level TEXT NOT NULL,
    triggered_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '联防中',
    lifted_at TEXT,
    consecutive_clean_reviews INTEGER NOT NULL DEFAULT 0,
    last_review_date TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (source_record_id) REFERENCES pest_disease_records(id),
    FOREIGN KEY (area_id) REFERENCES areas(id)
  );

  CREATE TABLE IF NOT EXISTS epidemic_operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    epidemic_id INTEGER NOT NULL,
    area_id INTEGER NOT NULL,
    operation_id INTEGER NOT NULL,
    is_source_area INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (epidemic_id) REFERENCES epidemic_events(id),
    FOREIGN KEY (area_id) REFERENCES areas(id),
    FOREIGN KEY (operation_id) REFERENCES maintenance_operations(id)
  );

  CREATE TABLE IF NOT EXISTS epidemic_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    epidemic_id INTEGER NOT NULL,
    area_id INTEGER NOT NULL,
    reviewer TEXT NOT NULL,
    review_date TEXT NOT NULL,
    has_recurrence INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (epidemic_id) REFERENCES epidemic_events(id),
    FOREIGN KEY (area_id) REFERENCES areas(id)
  );

  CREATE TABLE IF NOT EXISTS area_patrol_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    area_id INTEGER NOT NULL UNIQUE,
    normal_frequency_days INTEGER NOT NULL DEFAULT 7,
    enhanced_frequency_days INTEGER,
    enhanced_until TEXT,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (area_id) REFERENCES areas(id)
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

  const insertMaterial = db.prepare(
    "INSERT INTO materials (name, category, unit, spec, safety_stock, current_stock) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const materialsData = [
    ["木麻黄苗", "苗木", "株", "高50cm", 500, 3200],
    ["台湾相思苗", "苗木", "株", "高40cm", 300, 1500],
    ["湿地松苗", "苗木", "株", "高60cm", 300, 800],
    ["秋茄苗", "苗木", "株", "高30cm", 400, 2000],
    ["海滨木槿苗", "苗木", "株", "高50cm", 200, 600],
    ["樟树小苗", "苗木", "株", "高80cm", 150, 400],
    ["榕树小苗", "苗木", "株", "高60cm", 150, 300],
    ["土沉香苗", "苗木", "株", "高40cm", 100, 250],
    ["黄槿苗", "苗木", "株", "高50cm", 200, 700],
    ["马尾松苗", "苗木", "株", "高40cm", 300, 1200],
    ["复合肥", "肥料", "kg", "NPK 15-15-15", 200, 450],
    ["有机肥", "肥料", "kg", "腐熟鸡粪", 300, 680],
    ["缓释肥", "肥料", "kg", "长效缓释", 150, 280],
    ["杀虫剂", "农药", "L", "高效氯氰菊酯", 50, 85],
    ["杀菌剂", "农药", "L", "多菌灵", 50, 65],
    ["除草剂", "农药", "L", "草甘膦", 40, 45],
    ["生物制剂", "农药", "L", "Bt乳剂", 30, 32],
  ];
  const materialIds = [];
  const tx6 = db.transaction(() => {
    for (const m of materialsData) {
      const info = insertMaterial.run(...m);
      materialIds.push(info.lastInsertRowid);
    }
  });
  tx6();

  const insertStockIn = db.prepare(
    "INSERT INTO stock_in (material_id, quantity, unit_price, supplier, in_date, operator, notes) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const stockIns = [
    [0, 5000, 3.5, "绿源苗圃", "2025-02-10", "张经理", "首批木麻黄苗入库"],
    [1, 2000, 2.8, "绿源苗圃", "2025-08-15", "张经理", "台湾相思苗"],
    [2, 2000, 4.2, "岭东苗木基地", "2025-03-20", "李主任", "湿地松大苗"],
    [3, 3000, 1.5, "红树育苗场", "2025-12-20", "王工", "秋茄容器苗"],
    [4, 1000, 5.0, "绿源苗圃", "2026-02-15", "张经理", "海滨木槿"],
    [10, 1000, 2.8, "绿洲农资", "2026-03-01", "陈采购", "复合肥批量进货"],
    [11, 1500, 1.2, "本地有机肥厂", "2026-03-05", "陈采购", "腐熟有机肥"],
    [12, 500, 4.5, "绿洲农资", "2026-03-10", "陈采购", "缓释肥"],
    [13, 150, 35, "绿洲农资", "2026-02-28", "陈采购", "杀虫剂"],
    [14, 100, 42, "绿洲农资", "2026-02-28", "陈采购", "杀菌剂"],
    [15, 80, 28, "绿洲农资", "2026-02-28", "陈采购", "除草剂"],
  ];
  const tx7 = db.transaction(() => {
    for (const si of stockIns) {
      insertStockIn.run(
        materialIds[si[0]],
        si[1],
        si[2],
        si[3],
        si[4],
        si[5],
        si[6],
      );
    }
  });
  tx7();

  const insertStockOut = db.prepare(
    "INSERT INTO stock_out (material_id, quantity, out_type, operation_id, task_id, area_id, out_date, operator, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const stockOuts = [
    [
      0,
      2000,
      "任务领用",
      null,
      1,
      1,
      "2025-03-15",
      "海鹰养护队",
      "东岬坡木麻黄种植",
    ],
    [
      1,
      800,
      "任务领用",
      null,
      2,
      1,
      "2025-09-20",
      "绿岛先锋队",
      "东岬坡台湾相思",
    ],
    [
      2,
      1500,
      "任务领用",
      null,
      3,
      2,
      "2025-04-10",
      "海鹰养护队",
      "西湾岭湿地松",
    ],
    [
      2,
      300,
      "补植领用",
      null,
      4,
      2,
      "2025-11-05",
      "长青作业组",
      "西湾岭湿地松补植",
    ],
    [
      3,
      1200,
      "任务领用",
      null,
      5,
      3,
      "2026-01-18",
      "蓝海守护队",
      "北屿背风区秋茄",
    ],
    [
      0,
      3000,
      "任务领用",
      null,
      6,
      4,
      "2026-02-28",
      "海鹰养护队",
      "南滩风口带木麻黄",
    ],
    [
      4,
      500,
      "任务领用",
      null,
      7,
      4,
      "2026-03-12",
      "绿岛先锋队",
      "南滩风口带海滨木槿",
    ],
    [10, 80, "作业领用", 2, null, 1, "2026-04-18", "海鹰养护队", "东岬坡施肥"],
    [15, 10, "作业领用", 3, null, 1, "2026-05-05", "海鹰养护队", "东岬坡除草"],
    [
      13,
      15,
      "作业领用",
      4,
      null,
      2,
      "2026-03-22",
      "海鹰养护队",
      "西湾岭防治松梢螟",
    ],
    [11, 50, "作业领用", 6, null, 2, "2026-05-01", "长青作业组", "西湾岭施肥"],
    [
      16,
      8,
      "作业领用",
      7,
      null,
      3,
      "2026-04-05",
      "蓝海守护队",
      "红树林蟹害防治",
    ],
    [
      12,
      120,
      "作业领用",
      10,
      null,
      4,
      "2026-04-25",
      "海鹰养护队",
      "风口带施肥",
    ],
    [14, 12, "作业领用", 11, null, 4, "2026-05-08", "海鹰养护队", "立枯病防治"],
    [
      10,
      60,
      "作业领用",
      13,
      null,
      5,
      "2026-04-15",
      "长青作业组",
      "中脊台地施肥",
    ],
    [
      11,
      40,
      "作业领用",
      15,
      null,
      7,
      "2026-04-30",
      "长青作业组",
      "西北谷地施肥",
    ],
    [
      13,
      6,
      "作业领用",
      16,
      null,
      7,
      "2026-05-15",
      "长青作业组",
      "西北谷地防虫",
    ],
    [
      10,
      70,
      "作业领用",
      18,
      null,
      8,
      "2026-04-20",
      "海鹰养护队",
      "东北丘陵施肥",
    ],
  ];
  const tx8 = db.transaction(() => {
    for (const so of stockOuts) {
      insertStockOut.run(
        materialIds[so[0]],
        so[1],
        so[2],
        so[3],
        so[4] ? taskIds[so[4] - 1] : null,
        areaIds[so[5] - 1],
        so[6],
        so[7],
        so[8],
      );
    }
  });
  tx8();

  const insertNeighbor = db.prepare(
    "INSERT OR IGNORE INTO area_neighbors (area_id, neighbor_area_id) VALUES (?, ?)",
  );
  const neighbors = [
    [1, 5],
    [5, 1],
    [1, 6],
    [6, 1],
    [1, 4],
    [4, 1],
    [2, 7],
    [7, 2],
    [2, 8],
    [8, 2],
    [2, 5],
    [5, 2],
    [3, 7],
    [7, 3],
    [3, 8],
    [8, 3],
    [4, 6],
    [6, 4],
    [5, 6],
    [6, 5],
    [5, 8],
    [8, 5],
    [5, 7],
    [7, 5],
    [7, 8],
    [8, 7],
  ];
  const tx9 = db.transaction(() => {
    for (const n of neighbors) {
      insertNeighbor.run(areaIds[n[0] - 1], areaIds[n[1] - 1]);
    }
  });
  tx9();

  const insertPatrolSetting = db.prepare(
    "INSERT INTO area_patrol_settings (area_id, normal_frequency_days) VALUES (?, ?)",
  );
  const tx10 = db.transaction(() => {
    for (const aid of areaIds) {
      insertPatrolSetting.run(aid, 7);
    }
  });
  tx10();

  const insertPestRecord = db.prepare(
    `INSERT INTO pest_disease_records
     (area_id, category, species_name, hazard_level, discoverer, discover_date, affected_area, description)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const pestRecords = [
    [
      2,
      "虫害",
      "松梢螟",
      "一般",
      "海鹰养护队",
      "2026-03-15",
      5.2,
      "西湾岭湿地松发现松梢螟危害，新梢枯褐",
    ],
    [
      3,
      "虫害",
      "红树林蟹",
      "轻微",
      "蓝海守护队",
      "2026-03-28",
      2.1,
      "北屿背风区秋茄根部发现蟹类啃食",
    ],
    [
      4,
      "病害",
      "立枯病",
      "一般",
      "海鹰养护队",
      "2026-04-20",
      3.8,
      "南滩风口带木麻黄幼苗立枯病",
    ],
    [
      7,
      "虫害",
      "蚜虫",
      "轻微",
      "长青作业组",
      "2026-05-05",
      1.5,
      "西北谷地盘黄槿发现蚜虫",
    ],
    [
      1,
      "虫害",
      "木麻黄毒蛾",
      "严重",
      "海鹰养护队",
      "2026-05-25",
      12.6,
      "东岬坡木麻黄大面积发现毒蛾幼虫，危害严重",
    ],
  ];
  const pestRecordIds = [];
  const tx11 = db.transaction(() => {
    for (const pr of pestRecords) {
      const info = insertPestRecord.run(
        areaIds[pr[0] - 1],
        pr[1],
        pr[2],
        pr[3],
        pr[4],
        pr[5],
        pr[6],
        pr[7],
      );
      pestRecordIds.push(info.lastInsertRowid);
    }
  });
  tx11();

  const insertEpidemic = db.prepare(
    `INSERT INTO epidemic_events
     (source_record_id, area_id, pest_category, species_name, hazard_level, triggered_at, status, consecutive_clean_reviews, last_review_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const epidemicInfo = insertEpidemic.run(
    pestRecordIds[4],
    areaIds[0],
    "虫害",
    "木麻黄毒蛾",
    "严重",
    "2026-05-25 14:30:00",
    "联防中",
    0,
    null,
  );
  const epidemicId = epidemicInfo.lastInsertRowid;
  db.prepare(
    "UPDATE pest_disease_records SET epidemic_id = ? WHERE id = ?",
  ).run(epidemicId, pestRecordIds[4]);

  db.prepare(
    `UPDATE area_patrol_settings SET enhanced_frequency_days = 2, enhanced_until = ? WHERE area_id IN (?, ?, ?)`,
  ).run("2026-07-25", areaIds[0], areaIds[3], areaIds[4]);

  const today = new Date().toISOString().slice(0, 10);
  const insertEpidemicOpLink = db.prepare(
    "INSERT INTO epidemic_operations (epidemic_id, area_id, operation_id, is_source_area) VALUES (?, ?, ?, ?)",
  );
  const insertEpidemicOpRec = db.prepare(
    `INSERT INTO maintenance_operations (area_id, operation_type, labor_count, materials, operation_date, notes)
     VALUES (?, '病虫害防治', ?, ?, ?, ?)`,
  );
  const epidemicOps = [
    [
      1,
      6,
      "杀虫剂25L、喷雾器3台",
      today + " 联防作业：木麻黄毒蛾防治（原发区）",
      1,
    ],
    [
      5,
      4,
      "杀虫剂15L、喷雾器2台",
      today + " 联防作业：预防性喷药（相邻中脊台地）",
      0,
    ],
    [
      4,
      3,
      "杀虫剂20L、喷雾器2台",
      today + " 联防作业：预防性喷药（相邻南滩风口带）",
      0,
    ],
    [6, 2, "生物制剂10L", today + " 联防作业：预防性喷药（相邻东南岬角）", 0],
  ];
  const tx12 = db.transaction(() => {
    for (const eo of epidemicOps) {
      const opInfo = insertEpidemicOpRec.run(
        areaIds[eo[0] - 1],
        eo[1],
        eo[2],
        today,
        eo[3],
      );
      insertEpidemicOpLink.run(
        epidemicId,
        areaIds[eo[0] - 1],
        opInfo.lastInsertRowid,
        eo[4],
      );
    }
  });
  tx12();
}

module.exports = db;
