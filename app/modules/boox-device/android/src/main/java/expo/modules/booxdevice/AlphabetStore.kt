package expo.modules.booxdevice

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.util.concurrent.Executors

// Adapted from WritableCalendar's MonthInkStore: one ordered executor and one
// SQLite transaction per edit. A native inbox closes the pen-up/JS-save crash gap.
internal class AlphabetStore private constructor(context: Context) :
  SQLiteOpenHelper(context.applicationContext, "handwriter.db", null, 1) {
  private val executor = Executors.newSingleThreadExecutor()
  override fun onConfigure(db: SQLiteDatabase) {
    db.execSQL("PRAGMA synchronous=FULL")
  }
  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL("CREATE TABLE projects (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
    db.execSQL("CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    db.execSQL("CREATE TABLE inbox (position INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, data TEXT NOT NULL)")
  }
  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
  fun load(complete: (Result<Map<String, Any?>>) -> Unit) = execute(complete) {
    val db = readableDatabase
    val projects = readRecords(db, "projects", "rowid")
    val pending = readRecords(db, "inbox", "position")
    val selected = db.rawQuery("SELECT value FROM metadata WHERE key='selected'", null).use { if (it.moveToFirst()) it.getString(0) else null }
    mapOf("projects" to projects, "pending" to pending, "selectedId" to selected)
  }
  private fun readRecords(db: SQLiteDatabase, table: String, order: String): List<String> {
    val records = ArrayList<String>()
    // Only internal table/order names reach this query. User data and offsets
    // remain bound parameters, and the stored schema and payload never change.
    db.rawQuery("SELECT rowid, length(CAST(data AS BLOB)) FROM $table ORDER BY $order", null).use { rows ->
      while (rows.moveToNext()) {
        val rowId = rows.getLong(0)
        val json = readPayload(db, table, rowId, rows.getLong(1))
        records.add(json)
      }
    }
    return records
  }
  private fun readPayload(db: SQLiteDatabase, table: String, rowId: Long, length: Long) = readChunkedUtf8(length) { offset, count ->
    db.rawQuery("SELECT substr(CAST(data AS BLOB), ?, ?) FROM $table WHERE rowid = ?",
      arrayOf((offset + 1).toString(), count.toString(), rowId.toString())).use { chunk ->
      check(chunk.moveToFirst()) { "Stored alphabet data is missing" }
      chunk.getBlob(0)
    }
  }
  fun exportSnapshot(id: String, revision: Int, complete: (Result<String>) -> Unit) = execute(complete) {
    val db = readableDatabase
    // All journal/save operations use this same executor. A durable stroke that
    // has not reached its saved snapshot must prevent transfer.
    db.rawQuery("SELECT COUNT(*) FROM inbox", null).use {
      check(it.moveToFirst() && it.getLong(0) == 0L) { "Wait for all strokes to finish saving before exporting" }
    }
    val text = db.rawQuery("SELECT rowid, length(CAST(data AS BLOB)) FROM projects WHERE id = ?", arrayOf(id)).use {
      check(it.moveToFirst()) { "The saved alphabet could not be found" }
      readPayload(db, "projects", it.getLong(0), it.getLong(1))
    }
    val project = readProjectMetadata(text)
    check(project.id == id && project.revision == revision) { "The saved alphabet changed; try exporting again" }
    check(project.activeSampleId == null && project.invalidSampleId == null) { "Finish the current sample before exporting" }
    text
  }
  fun journal(id: String, data: String, complete: (Result<Unit>) -> Unit) = execute(complete) {
    writableDatabase.insertWithOnConflict("inbox", null, ContentValues().apply { put("id", id); put("data", data) }, SQLiteDatabase.CONFLICT_IGNORE)
    Unit
  }
  fun save(id: String, data: String, handledIds: List<String>, selected: Boolean, complete: (Result<Unit>) -> Unit) = execute(complete) {
    val value = readProjectMetadata(data)
    check(value.id == id && value.schemaVersion == 1) { "Invalid alphabet project" }
    val db = writableDatabase
    db.beginTransaction()
    try {
      db.insertOrThrowOrReplace("projects", ContentValues().apply { put("id", id); put("data", data) })
      for (strokeId in handledIds) db.delete("inbox", "id=?", arrayOf(strokeId))
      if (selected) select(db, id)
      db.setTransactionSuccessful()
    } finally { db.endTransaction() }
  }
  fun select(id: String, complete: (Result<Unit>) -> Unit) = execute(complete) { select(writableDatabase, id) }
  private fun select(db: SQLiteDatabase, id: String) {
    db.insertOrThrowOrReplace("metadata", ContentValues().apply { put("key", "selected"); put("value", id) })
  }
  private fun SQLiteDatabase.insertOrThrowOrReplace(table: String, values: ContentValues) {
    check(insertWithOnConflict(table, null, values, SQLiteDatabase.CONFLICT_REPLACE) != -1L) { "Could not save handwriting" }
  }
  private fun <T> execute(complete: (Result<T>) -> Unit, action: () -> T) { executor.execute { complete(runCatching(action)) } }
  companion object {
    @Volatile private var instance: AlphabetStore? = null
    fun get(context: Context): AlphabetStore = instance ?: synchronized(this) {
      instance ?: AlphabetStore(context).also { instance = it }
    }
  }
}
