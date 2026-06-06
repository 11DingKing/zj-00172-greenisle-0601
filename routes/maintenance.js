const express = require("express");
const db = require("../db/database");
const router = express.Router();

router.get("/", (req, res) => {
  const { area_id, operation_type } = req.query;
  let sql = `
    SELECT mo.*, a.name as area_name
    FROM maintenance_operations mo
    LEFT JOIN areas a ON mo.area_id = a.id
    WHERE 1=1
  `;
  const params = [];
  if (area_id) {
    sql += " AND mo.area_id = ?";
    params.push(area_id);
  }
  if (operation_type) {
    sql += " AND mo.operation_type = ?";
    params.push(operation_type);
  }
  sql += " ORDER BY mo.operation_date DESC, mo.id DESC";
  const ops = db.prepare(sql).all(...params);
  res.json(ops);
});

router.get("/:id", (req, res) => {
  const op = db
    .prepare(
      `
    SELECT mo.*, a.name as area_name
    FROM maintenance_operations mo
    LEFT JOIN areas a ON mo.area_id = a.id
    WHERE mo.id = ?
  `,
    )
    .get(req.params.id);
  if (!op) return res.status(404).json({ error: "作业记录不存在" });
  res.json(op);
});

router.post("/", (req, res) => {
  const {
    area_id,
    operation_type,
    labor_count,
    materials,
    operation_date,
    notes,
  } = req.body;
  if (!area_id || !operation_type || !operation_date) {
    return res.status(400).json({ error: "缺少必填字段" });
  }
  const validTypes = ["浇灌", "施肥", "病虫害防治", "除草"];
  if (!validTypes.includes(operation_type)) {
    return res
      .status(400)
      .json({ error: "作业类型无效，应为：浇灌、施肥、病虫害防治、除草" });
  }
  try {
    const info = db
      .prepare(
        `
      INSERT INTO maintenance_operations (area_id, operation_type, labor_count, materials, operation_date, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        area_id,
        operation_type,
        labor_count || 0,
        materials || "",
        operation_date,
        notes || "",
      );
    const op = db
      .prepare("SELECT * FROM maintenance_operations WHERE id = ?")
      .get(info.lastInsertRowid);
    res.status(201).json(op);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM maintenance_operations WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "作业记录不存在" });
  const { operation_type, labor_count, materials, operation_date, notes } =
    req.body;
  if (operation_type) {
    const validTypes = ["浇灌", "施肥", "病虫害防治", "除草"];
    if (!validTypes.includes(operation_type)) {
      return res.status(400).json({ error: "作业类型无效" });
    }
  }
  db.prepare(
    `
    UPDATE maintenance_operations SET
      operation_type = COALESCE(?, operation_type),
      labor_count = COALESCE(?, labor_count),
      materials = COALESCE(?, materials),
      operation_date = COALESCE(?, operation_date),
      notes = COALESCE(?, notes)
    WHERE id = ?
  `,
  ).run(
    operation_type || null,
    labor_count !== undefined ? labor_count : null,
    materials !== undefined ? materials : null,
    operation_date || null,
    notes !== undefined ? notes : null,
    req.params.id,
  );
  const op = db
    .prepare("SELECT * FROM maintenance_operations WHERE id = ?")
    .get(req.params.id);
  res.json(op);
});

router.delete("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM maintenance_operations WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "作业记录不存在" });
  db.prepare("DELETE FROM maintenance_operations WHERE id = ?").run(
    req.params.id,
  );
  res.json({ message: "删除成功" });
});

module.exports = router;
