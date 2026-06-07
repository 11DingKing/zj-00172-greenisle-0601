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

  for (const op of ops) {
    op.stock_outs = db
      .prepare(
        `SELECT so.*, m.name as material_name, m.category as material_category, m.unit as material_unit
         FROM stock_out so LEFT JOIN materials m ON so.material_id = m.id
         WHERE so.operation_id = ?`,
      )
      .all(op.id);
  }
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
  op.stock_outs = db
    .prepare(
      `SELECT so.*, m.name as material_name, m.category as material_category, m.unit as material_unit
       FROM stock_out so LEFT JOIN materials m ON so.material_id = m.id
       WHERE so.operation_id = ?`,
    )
    .all(op.id);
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
    stock_items,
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
    const tx = db.transaction(() => {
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
      const opId = info.lastInsertRowid;

      const warnings = [];
      if (stock_items && stock_items.length > 0) {
        const insertOut = db.prepare(
          `INSERT INTO stock_out (material_id, quantity, out_type, operation_id, area_id, out_date, operator, notes)
           VALUES (?, ?, '作业领用', ?, ?, ?, ?, ?)`,
        );
        const updateStock = db.prepare(
          "UPDATE materials SET current_stock = current_stock - ? WHERE id = ?",
        );
        const checkStock = db.prepare(
          "SELECT current_stock, safety_stock, name, unit FROM materials WHERE id = ?",
        );
        for (const item of stock_items) {
          const mat = checkStock.get(item.material_id);
          if (!mat) throw new Error(`物料ID ${item.material_id} 不存在`);
          if (mat.current_stock < item.quantity) {
            throw new Error(`【${mat.name}】库存不足：当前 ${mat.current_stock}${mat.unit}，需要 ${item.quantity}${mat.unit}`);
          }
          insertOut.run(
            item.material_id,
            item.quantity,
            opId,
            area_id,
            operation_date,
            item.operator || "",
            item.notes || `养护作业：${operation_type}`,
          );
          updateStock.run(item.quantity, item.material_id);
          const after = checkStock.get(item.material_id);
          if (after.current_stock <= after.safety_stock) {
            warnings.push({
              material_id: item.material_id,
              name: after.name,
              current_stock: after.current_stock,
              safety_stock: after.safety_stock,
              unit: after.unit,
            });
          }
        }
      }
      return { opId, warnings };
    });

    const result = tx();
    const op = db
      .prepare("SELECT * FROM maintenance_operations WHERE id = ?")
      .get(result.opId);
    op.stock_warnings = result.warnings;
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

  const tx = db.transaction(() => {
    const outs = db
      .prepare("SELECT material_id, quantity FROM stock_out WHERE operation_id = ?")
      .all(req.params.id);
    for (const o of outs) {
      db.prepare("UPDATE materials SET current_stock = current_stock + ? WHERE id = ?").run(
        o.quantity,
        o.material_id,
      );
    }
    db.prepare("DELETE FROM stock_out WHERE operation_id = ?").run(req.params.id);
    db.prepare("DELETE FROM maintenance_operations WHERE id = ?").run(req.params.id);
  });
  tx();
  res.json({ message: "删除成功，关联出库已回滚" });
});

module.exports = router;
