package kz.remiel

import android.content.ContentValues
import android.content.Context
import android.database.DatabaseUtils
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

internal data class SavedTrip(val id: String, val options: JSONObject, val state: JSONObject?)

internal fun requireTripId(id: String): String {
    require(id.matches(Regex("[A-Za-z0-9_-]{1,80}"))) { "Invalid trip ID" }
    return id
}

/** Agent state, journal metadata and the PSP outbox. One transaction per agent step. */
internal class TripStore private constructor(private val appContext: Context) : SQLiteOpenHelper(appContext, "remiel-agent.db", null, 1) {
    companion object {
        @Volatile private var instance: TripStore? = null
        fun get(context: Context): TripStore = instance ?: synchronized(this) {
            instance ?: TripStore(context.applicationContext).also { instance = it }
        }
    }

    init { setWriteAheadLoggingEnabled(true) }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE trip (id TEXT PRIMARY KEY, options TEXT NOT NULL, state TEXT, " +
            "active INTEGER NOT NULL DEFAULT 0, acked INTEGER NOT NULL DEFAULT 0)")
        db.execSQL("CREATE UNIQUE INDEX trip_single_active ON trip(active) WHERE active=1")
        db.execSQL("CREATE TABLE journal (id INTEGER PRIMARY KEY, trip_id TEXT NOT NULL, event TEXT NOT NULL, " +
            "wall_ms INTEGER NOT NULL)")
        db.execSQL("CREATE TABLE outbox (trip_id TEXT NOT NULL, tag TEXT NOT NULL, seq INTEGER NOT NULL, " +
            "body TEXT NOT NULL, PRIMARY KEY(trip_id, tag, seq))")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        error("Missing Remiel database migration $oldVersion -> $newVersion")
    }

    private inline fun <T> transaction(block: (SQLiteDatabase) -> T): T {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val result = block(db)
            db.setTransactionSuccessful()
            return result
        } finally { db.endTransaction() }
    }

    fun active(): SavedTrip? = readTrip("active=1", null)
    fun trip(id: String): SavedTrip? = readTrip("id=?", arrayOf(id))

    private fun readTrip(where: String, args: Array<String>?): SavedTrip? =
        readableDatabase.rawQuery("SELECT id, options, state FROM trip WHERE $where", args).use { row ->
            if (!row.moveToFirst()) null
            else SavedTrip(row.getString(0), JSONObject(row.getString(1)),
                if (row.isNull(2)) null else JSONObject(row.getString(2)))
        }

    fun activate(id: String, options: JSONObject): SavedTrip {
        transaction { db ->
            val previous = DatabaseUtils.stringForQuery(db, "SELECT MAX(id) FROM trip WHERE active=1", null)
            check(previous == null || previous == id) { "Stop the current trip before starting another" }
            ensureTrip(db, id)
            db.execSQL("UPDATE trip SET options=?, active=1 WHERE id=?", arrayOf(options.toString(), id))
        }
        NoticeLanguage.save(appContext, options.optString("language"))
        return checkNotNull(trip(id))
    }

    fun stopActive() {
        writableDatabase.execSQL("UPDATE trip SET active=0 WHERE active=1")
    }

    private fun ensureTrip(db: SQLiteDatabase, id: String) {
        db.execSQL("INSERT OR IGNORE INTO trip(id,options) VALUES(?,'{}')", arrayOf(id))
    }

    /** Outbox effects carry the agent's own trip_id, which must match the service trip. */
    fun commit(id: String, state: JSONObject, event: String, wallMs: Long, effects: JSONArray) = transaction { db ->
        for (index in 0 until effects.length()) {
            val effect = effects.getJSONObject(index)
            when (effect.getString("kind")) {
                "outbox.enqueue" -> {
                    val item = effect.getJSONObject("item")
                    require(item.getString("trip_id") == id) { "Unexpected outbox trip ID" }
                    when (item.getString("kind")) {
                        "register" -> enqueue(db, id, "register", 0, item)
                        "control" -> enqueue(db, id, "control", item.getLong("control_id"), item)
                        "ping", "checkpoint" -> enqueue(db, id, "pings", item.getLong("seq"), item)
                        else -> error("Unknown outbox item")
                    }
                }
                "outbox.ack" -> {
                    val target = effect.getJSONObject("target")
                    when (target.getString("kind")) {
                        "register" -> remove(db, id, "register", 0)
                        "control" -> remove(db, id, "control", target.getLong("control_id"))
                        "pings" -> {
                            val seqs = target.getJSONArray("acked_seqs")
                            ackPings(db, id, (0 until seqs.length()).map(seqs::getLong), target.getLong("acked_up_to"))
                        }
                    }
                }
            }
        }
        db.execSQL("UPDATE trip SET state=? WHERE id=?", arrayOf(state.toString(), id))
        db.execSQL("INSERT INTO journal(trip_id,event,wall_ms) VALUES(?,?,?)", arrayOf<Any>(id, event, wallMs))
        db.execSQL("DELETE FROM journal WHERE id <= (SELECT MAX(id) FROM journal) - 512")
    }

    fun append(id: String, seq: Long, body: JSONObject) = transaction { db ->
        ensureTrip(db, id)
        enqueue(db, id, "pings", seq, body)
    }

    private fun enqueue(db: SQLiteDatabase, id: String, tag: String, seq: Long, body: JSONObject) {
        require(seq >= 0 && (tag == "register" || seq > 0)) { "Invalid outbox sequence" }
        db.insertWithOnConflict("outbox", null, ContentValues().apply {
            put("trip_id", id)
            put("tag", tag)
            put("seq", seq)
            put("body", body.toString())
        }, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun remove(db: SQLiteDatabase, id: String, tag: String, seq: Long) {
        db.delete("outbox", "trip_id=? AND tag=? AND seq=?", arrayOf(id, tag, seq.toString()))
    }

    fun ackPings(id: String, seqs: List<Long>, upTo: Long) = transaction { db -> ackPings(db, id, seqs, upTo) }

    private fun ackPings(db: SQLiteDatabase, id: String, seqs: List<Long>, upTo: Long) {
        seqs.forEach { remove(db, id, "pings", it) }
        db.delete("outbox", "trip_id=? AND tag='pings' AND seq<=?", arrayOf(id, upTo.toString()))
        db.execSQL("UPDATE trip SET acked=MAX(acked,?) WHERE id=?", arrayOf<Any>(upTo, id))
    }

    /** The stored AgentOutboxItem records which `request` needs. */
    fun read(id: String, request: JSONObject): JSONArray {
        val kind = request.getString("kind")
        val where: String
        val args = mutableListOf(id)
        var limit = 1
        when (kind) {
            "register" -> where = "tag='register'"
            "control" -> {
                where = "tag='control' AND seq=?"
                args += request.getLong("control_id").toString()
            }
            "pings" -> {
                where = "tag='pings' AND seq>? AND seq<=?"
                args += request.getLong("after_seq").toString()
                args += request.getLong("up_to_seq").toString()
                limit = request.getInt("max_batch").coerceIn(1, 100)
            }
            else -> return JSONArray()
        }
        // CAST keeps numeric comparison for the text-bound parameters.
        val clause = where.replace("seq>?", "seq>CAST(? AS INTEGER)").replace("seq<=?", "seq<=CAST(? AS INTEGER)")
            .replace("seq=?", "seq=CAST(? AS INTEGER)")
        return readableDatabase.rawQuery(
            "SELECT body FROM outbox WHERE trip_id=? AND $clause ORDER BY seq LIMIT $limit",
            args.toTypedArray(),
        ).use { rows -> JSONArray().apply { while (rows.moveToNext()) put(JSONObject(rows.getString(0))) } }
    }

    fun pending(id: String): Long = DatabaseUtils.longForQuery(
        readableDatabase, "SELECT COUNT(*) FROM outbox WHERE trip_id=?", arrayOf(id))

    fun pendingPings(id: String): Long = DatabaseUtils.longForQuery(
        readableDatabase, "SELECT COUNT(*) FROM outbox WHERE trip_id=? AND tag='pings'", arrayOf(id))

    fun acked(id: String): Long = DatabaseUtils.longForQuery(
        readableDatabase, "SELECT COALESCE(MAX(acked),0) FROM trip WHERE id=?", arrayOf(id))
}
