const express = require("express");
const db = require("../db/database");
const router = express.Router();

const VALID_CATEGORIES = ["苗木", "肥料", "农药", "其他"];
const VALID_OUT_TYPES = ["作业领用", "任务领用", "补植领用", "损耗", "其他"];

// ============ 物料管理 ============

router.get("/materials", (req, res) => {
  const { category } = req.query;
  let sql = "SELECT * FROM materials WHERE 1=1";
  const params = [];
  if (category) {
    sql += " AND category = ?";
    params.push(category);
  }
  sql += " ORDER BY category, name";
  const materials = db.prepare(sql).all(...params);
  res.json(materials);
});

router.get("/materials/:id", (req, res) => {
  const m = db.prepare("SELECT * FROM materials WHERE id = ?").get(req.params.id);
  if (!m) return res.status(404).json({ error: "物料不存在" });
  res.json(m);
});

router.post("/materials", (req, res) => {
  const { name, category, unit, spec, safety_stock } = req.body;
  if (!name || !category) {
    return res.status(400).json({ error: "物料名称和品类为必填项" });
  }
  if (!VALID_CATEGORIES.includes(category)) {
    return res.status(400).json({ error: "品类无效" });
  }
  try {
    const info = db
      .prepare(
        `INSERT INTO materials (name, category, unit, spec, safety_stock, current_stock)
         VALUES (?, ?, ?, ?, ?, 0)`,
      )
      .run(
        name,
        category,
        unit || "kg",
        spec || "",
        safety_stock !== undefined ? safety_stock : 0,
      );
    const m = db.prepare("SELECT * FROM materials WHERE id = ?").get(info.lastInsertRowid);
    res.status(201).json(m);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/materials/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM materials WHERE id = ?").get(req.params.id);
  if (!existing) return res.status(404).json({ error: "物料不存在" });
  const { name, category, unit, spec, safety_stock } = req.body;
  if (category && !VALID_CATEGORIES.includes(category)) {
    return res.status(400).json({ error: "品类无效" });
  }
  db.prepare(
    `UPDATE materials SET
      name = COALESCE(?, name),
      category = COALESCE(?, category),
      unit = COALESCE(?, unit),
      spec = COALESCE(?, spec),
      safety_stock = COALESCE(?, safety_stock)
     WHERE id = ?`,
  ).run(
    name || null,
    category || null,
    unit || null,
    spec !== undefined ? spec : null,
    safety_stock !== undefined ? safety_stock : null,
    req.params.id,
  );
  const m = db.prepare("SELECT * FROM materials WHERE id = ?").get(req.params.id);
  res.json(m);
});

router.delete("/materials/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM materials WHERE id = ?").get(req.params.id);
  if (!existing) return res.status(404).json({ error: "物料不存在" });
  const used = db
    .prepare(
      "SELECT COUNT(*) as c FROM stock_in WHERE material_id = ? UNION ALL SELECT COUNT(*) FROM stock_out WHERE material_id = ?",
    )
    .all(req.params.id, req.params.id);
  const totalUsed = used.reduce((s, r) => s + r.c, 0);
  if (totalUsed > 0) {
    return res.status(400).json({ error: "该物料已有出入库记录，无法删除" });
  }
  db.prepare("DELETE FROM materials WHERE id = ?").run(req.params.id);
  res.json({ message: "删除成功" });
});

// ============ 库存台账查询 ============

router.get("/stock", (req, res) => {
  const { category, low_stock } = req.query;
  let sql = `
    SELECT m.*,
      COALESCE((SELECT SUM(quantity) FROM stock_in WHERE material_id = m.id), 0) as total_in,
      COALESCE((SELECT SUM(quantity) FROM stock_out WHERE material_id = m.id), 0) as total_out,
      (m.current_stock <= m.safety_stock) as is_low
    FROM materials m
    WHERE 1=1
  `;
  const params = [];
  if (category) {
    sql += " AND m.category = ?";
    params.push(category);
  }
  if (low_stock === "1") {
    sql += " AND m.current_stock <= m.safety_stock";
  }
  sql += " ORDER BY m.category, m.name";
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

// ============ 入库管理 ============

router.get("/stock-in", (req, res) => {
  const { material_id } = req.query;
  let sql = `
    SELECT si.*, m.name as material_name, m.category as material_category, m.unit as material_unit
    FROM stock_in si
    LEFT JOIN materials m ON si.material_id = m.id
    WHERE 1=1
  `;
  const params = [];
  if (material_id) {
    sql += " AND si.material_id = ?";
    params.push(material_id);
  }
  sql += " ORDER BY si.in_date DESC, si.id DESC";
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.post("/stock-in", (req, res) => {
  const { material_id, quantity, unit_price, supplier, in_date, operator, notes } = req.body;
  if (!material_id || !quantity || !in_date) {
    return res.status(400).json({ error: "物料、数量、入库日期为必填项" });
  }
  const material = db.prepare("SELECT * FROM materials WHERE id = ?").get(material_id);
  if (!material) return res.status(404).json({ error: "物料不存在" });

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO stock_in (material_id, quantity, unit_price, supplier, in_date, operator, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        material_id,
        quantity,
        unit_price || null,
        supplier || "",
        in_date,
        operator || "",
        notes || "",
      );
    db.prepare("UPDATE materials SET current_stock = current_stock + ? WHERE id = ?").run(
      quantity,
      material_id,
    );
    return info.lastInsertRowid;
  });

  try {
    const id = tx();
    const row = db
      .prepare(
        `SELECT si.*, m.name as material_name, m.unit as material_unit
         FROM stock_in si LEFT JOIN materials m ON si.material_id = m.id WHERE si.id = ?`,
      )
      .get(id);
    res.status(201).json(row);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============ 出库管理 ============

router.get("/stock-out", (req, res) => {
  const { material_id, area_id, out_type } = req.query;
  let sql = `
    SELECT so.*, m.name as material_name, m.category as material_category, m.unit as material_unit,
      a.name as area_name
    FROM stock_out so
    LEFT JOIN materials m ON so.material_id = m.id
    LEFT JOIN areas a ON so.area_id = a.id
    WHERE 1=1
  `;
  const params = [];
  if (material_id) {
    sql += " AND so.material_id = ?";
    params.push(material_id);
  }
  if (area_id) {
    sql += " AND so.area_id = ?";
    params.push(area_id);
  }
  if (out_type) {
    sql += " AND so.out_type = ?";
    params.push(out_type);
  }
  sql += " ORDER BY so.out_date DESC, so.id DESC";
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.post("/stock-out", (req, res) => {
  const {
    material_id,
    quantity,
    out_type,
    operation_id,
    task_id,
    area_id,
    out_date,
    operator,
    notes,
  } = req.body;

  if (!material_id || !quantity || !out_type || !out_date) {
    return res.status(400).json({ error: "物料、数量、出库类型、出库日期为必填项" });
  }
  if (!VALID_OUT_TYPES.includes(out_type)) {
    return res.status(400).json({ error: "出库类型无效" });
  }
  const material = db.prepare("SELECT * FROM materials WHERE id = ?").get(material_id);
  if (!material) return res.status(404).json({ error: "物料不存在" });
  if (material.current_stock < quantity) {
    return res.status(400).json({
      error: `库存不足，当前库存：${material.current_stock} ${material.unit}`,
      current_stock: material.current_stock,
    });
  }

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO stock_out (material_id, quantity, out_type, operation_id, task_id, area_id, out_date, operator, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        material_id,
        quantity,
        out_type,
        operation_id || null,
        task_id || null,
        area_id || null,
        out_date,
        operator || "",
        notes || "",
      );
    db.prepare("UPDATE materials SET current_stock = current_stock - ? WHERE id = ?").run(
      quantity,
      material_id,
    );
    const after = db.prepare("SELECT current_stock, safety_stock FROM materials WHERE id = ?").get(
      material_id,
    );
    return { id: info.lastInsertRowid, is_low: after.current_stock <= after.safety_stock };
  });

  try {
    const result = tx();
    const row = db
      .prepare(
        `SELECT so.*, m.name as material_name, m.unit as material_unit, m.current_stock,
          (m.current_stock <= m.safety_stock) as is_low
         FROM stock_out so LEFT JOIN materials m ON so.material_id = m.id WHERE so.id = ?`,
      )
      .get(result.id);
    res.status(201).json({ ...row, triggered_warning: result.is_low });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============ 库存预警 ============

router.get("/warnings", (req, res) => {
  const warnings = db
    .prepare(
      `SELECT m.*,
        (m.safety_stock - m.current_stock) as shortfall
       FROM materials m
       WHERE m.current_stock <= m.safety_stock
       ORDER BY (m.safety_stock - m.current_stock) DESC`,
    )
    .all();

  const total_in = db.prepare("SELECT COALESCE(SUM(quantity),0) as s FROM stock_in").get().s;
  const total_out = db.prepare("SELECT COALESCE(SUM(quantity),0) as s FROM stock_out").get().s;

  res.json({
    low_stock_items: warnings,
    total_warnings: warnings.length,
    total_stock_value: { total_in, total_out, net: total_in - total_out },
  });
});

// ============ 物料消耗与周转统计 ============

router.get("/consumption/by-area", (req, res) => {
  const { start_date, end_date } = req.query;
  let dateFilter = "";
  const params = [];
  if (start_date) {
    dateFilter += " AND so.out_date >= ?";
    params.push(start_date);
  }
  if (end_date) {
    dateFilter += " AND so.out_date <= ?";
    params.push(end_date);
  }
  const rows = db
    .prepare(
      `SELECT a.id, a.name,
        COALESCE(SUM(CASE WHEN m.category = '苗木' THEN so.quantity ELSE 0 END), 0) as seedling_qty,
        COALESCE(SUM(CASE WHEN m.category = '肥料' THEN so.quantity ELSE 0 END), 0) as fertilizer_qty,
        COALESCE(SUM(CASE WHEN m.category = '农药' THEN so.quantity ELSE 0 END), 0) as pesticide_qty,
        COUNT(so.id) as out_count
       FROM areas a
       LEFT JOIN stock_out so ON so.area_id = a.id
       LEFT JOIN materials m ON so.material_id = m.id
       WHERE 1=1 ${dateFilter}
       GROUP BY a.id
       ORDER BY a.id`,
    )
    .all(...params);
  res.json(rows);
});

router.get("/consumption/by-material", (req, res) => {
  const { start_date, end_date, category } = req.query;
  let sql = `
    SELECT m.id, m.name, m.category, m.unit, m.current_stock, m.safety_stock,
      COALESCE(SUM(so.quantity), 0) as consumed,
      COUNT(so.id) as out_count,
      (m.current_stock + COALESCE(SUM(so.quantity), 0)) as total_available
    FROM materials m
    LEFT JOIN stock_out so ON so.material_id = m.id
    WHERE 1=1
  `;
  const params = [];
  if (category) {
    sql += " AND m.category = ?";
    params.push(category);
  }
  if (start_date) {
    sql += " AND so.out_date >= ?";
    params.push(start_date);
  }
  if (end_date) {
    sql += " AND so.out_date <= ?";
    params.push(end_date);
  }
  sql += " GROUP BY m.id ORDER BY m.category, consumed DESC";
  const rows = db.prepare(sql).all(...params);
  const result = rows.map((r) => ({
    ...r,
    turnover_rate:
      r.total_available > 0
        ? Math.round((r.consumed / r.total_available) * 1000) / 10
        : 0,
  }));
  res.json(result);
});

module.exports = router;
