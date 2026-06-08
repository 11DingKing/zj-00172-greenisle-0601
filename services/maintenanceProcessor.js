const db = require("../db/database");
const { getStrategy, VALID_OPERATION_TYPES } = require("./operationStrategies");
const StockService = require("./stockService");

class MaintenanceOperationProcessor {
  static list(filters = {}) {
    const { area_id, operation_type } = filters;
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
      op.stock_outs = this._loadStockOuts(op.id);
    }
    return ops;
  }

  static getById(id) {
    const op = db
      .prepare(
        `
      SELECT mo.*, a.name as area_name
      FROM maintenance_operations mo
      LEFT JOIN areas a ON mo.area_id = a.id
      WHERE mo.id = ?
    `,
      )
      .get(id);
    if (!op) return null;
    op.stock_outs = this._loadStockOuts(op.id);
    return op;
  }

  static create(payload) {
    this._validateRequired(payload);
    const strategy = getStrategy(payload.operation_type);
    strategy.validate(payload);

    const enriched = strategy.beforeCreate(payload);

    const tx = db.transaction(() => {
      return this._doCreate(strategy, enriched);
    });

    const result = tx();
    const op = db.prepare("SELECT * FROM maintenance_operations WHERE id = ?").get(result.opId);
    op.stock_warnings = result.warnings;
    return op;
  }

  static createInExistingTransaction(payload) {
    this._validateRequired(payload);
    const strategy = getStrategy(payload.operation_type);
    strategy.validate(payload);
    const enriched = strategy.beforeCreate(payload);
    const result = this._doCreate(strategy, enriched);
    const op = db.prepare("SELECT * FROM maintenance_operations WHERE id = ?").get(result.opId);
    op.stock_warnings = result.warnings;
    return op;
  }

  static _validateRequired(payload) {
    if (!payload.area_id || !payload.operation_type || !payload.operation_date) {
      throw new Error("缺少必填字段");
    }
  }

  static _doCreate(strategy, enriched) {
    const opData = strategy.buildOperationData(enriched);
    const info = db
      .prepare(
        `
      INSERT INTO maintenance_operations (area_id, operation_type, labor_count, materials, operation_date, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        opData.area_id,
        opData.operation_type,
        opData.labor_count,
        opData.materials,
        opData.operation_date,
        opData.notes,
      );
    const opId = info.lastInsertRowid;

    const warnings = strategy.afterCreate(opId, enriched);
    return { opId, warnings };
  }

  static update(id, payload) {
    const existing = db.prepare("SELECT * FROM maintenance_operations WHERE id = ?").get(id);
    if (!existing) return null;

    if (payload.operation_type) {
      if (!VALID_OPERATION_TYPES.includes(payload.operation_type)) {
        throw new Error("作业类型无效");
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
      payload.operation_type || null,
      payload.labor_count !== undefined ? payload.labor_count : null,
      payload.materials !== undefined ? payload.materials : null,
      payload.operation_date || null,
      payload.notes !== undefined ? payload.notes : null,
      id,
    );

    return db.prepare("SELECT * FROM maintenance_operations WHERE id = ?").get(id);
  }

  static remove(id) {
    const existing = db.prepare("SELECT * FROM maintenance_operations WHERE id = ?").get(id);
    if (!existing) return null;

    const tx = db.transaction(() => {
      StockService.rollbackStockOutsByOperationId(id);
      db.prepare("DELETE FROM maintenance_operations WHERE id = ?").run(id);
    });
    tx();
    return { message: "删除成功，关联出库已回滚" };
  }

  static _loadStockOuts(operationId) {
    return db
      .prepare(
        `SELECT so.*, m.name as material_name, m.category as material_category, m.unit as material_unit
         FROM stock_out so LEFT JOIN materials m ON so.material_id = m.id
         WHERE so.operation_id = ?`,
      )
      .all(operationId);
  }
}

module.exports = MaintenanceOperationProcessor;
