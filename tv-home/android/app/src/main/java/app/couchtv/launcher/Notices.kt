package app.couchtv.launcher

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.TextUtils
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** One notification, as the bridge hands it over (bridge/notices.py). */
internal data class Notice(val title: String, val text: String, val seconds: Int)

/** What one answer from the bridge holds, and how long to wait after one that failed. Plain rules, no Android. */
internal object NoticeRules {
    const val WAIT_S = 25

    class Answer(val notices: List<Notice>, val cursor: Long)

    fun on(config: String?): Boolean =
        try { config != null && JSONObject(config).optJSONObject("home")?.optBoolean("notifications", false) == true } catch (e: Exception) { false }

    fun address(bridge: String, tv: String?, cursor: Long?): String {
        val q = mutableListOf<String>()
        if (!tv.isNullOrEmpty()) q.add("tv=" + URLEncoder.encode(tv, "UTF-8"))
        if (cursor != null) { q.add("after=$cursor"); q.add("wait=$WAIT_S") }
        return bridge.trimEnd('/') + "/api/notify" + if (q.isEmpty()) "" else "?" + q.joinToString("&")
    }

    /** null: not an answer from a bridge that knows notifications. */
    fun read(body: String): Answer? = try {
        val j = JSONObject(body)
        if (!j.optBoolean("ok") || !j.has("cursor")) null else {
            val a = j.optJSONArray("notices")
            val out = (0 until (a?.length() ?: 0)).mapNotNull { i ->
                val n = a?.optJSONObject(i) ?: return@mapNotNull null
                val text = n.optString("text").trim().take(280)
                if (text.isEmpty()) null else Notice(n.optString("title").trim().take(60), text, n.optInt("seconds", 8).coerceIn(3, 60))
            }
            Answer(out, j.getLong("cursor"))
        }
    } catch (e: Exception) { null }

    /** A refused key or an older bridge is not fixed by asking again soon; a bridge restarting is back in seconds. */
    fun pauseMs(status: Int, fails: Int): Long = when {
        status == 401 || status == 403 || status == 404 || status == 429 -> 300_000L
        else -> (2_000L shl fails.coerceIn(0, 5)).coerceAtMost(60_000L)
    }
}

/**
 * Notifications over whatever is playing (home.notifications in config.json, with the bridge). While the
 * screen is on the launcher keeps one request open to the bridge, which answers the moment something is
 * sent to POST /api/notify. The card shows at the top right and goes by itself. It never takes the
 * remote, unlike the doorbell card. With the screen off nothing is asked, and nothing is shown late.
 *
 * Over other apps it needs "display over other apps", which apply.sh grants when this is switched on.
 */
object Notices {
    private const val TAG = "couchtv.notices"
    private const val BUSY_MS = 1_000L

    private val main = Handler(Looper.getMainLooper())
    private var app: Context? = null
    private var watching = false
    private val waiting = ArrayDeque<Notice>()   // main thread only
    private var card: View? = null

    private class Setup(val bridge: String, val tv: String?, val key: String?)

    /** The running request loop. A newer one, or none, makes an older one stop after its last answer. */
    @Volatile private var turn: Loop? = null

    /** Called when the launcher starts and whenever apply.sh sends new settings. Safe to repeat. */
    fun start(ctx: Context) {
        app = ctx.applicationContext
        main.post {
            val c = app ?: return@post
            stopLoop()   // the address or the key may be new
            if (setup(c) == null) { unwatch(c); clear(); return@post }
            if (!watching) {
                val f = IntentFilter().apply { addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_SCREEN_OFF) }
                // screen on and off are system broadcasts: no other app can send them
                if (Build.VERSION.SDK_INT >= 33) c.registerReceiver(screen, f, Context.RECEIVER_EXPORTED)
                else c.registerReceiver(screen, f)
                watching = true
            }
            if (awake(c)) startLoop(c)
        }
    }

    private fun setup(c: Context): Setup? {
        val p = c.getSharedPreferences("home", Context.MODE_PRIVATE)
        if (!NoticeRules.on(p.getString("config", null))) return null
        val bridge = p.getString("bridge", null)?.takeIf { it.isNotEmpty() } ?: return null
        return Setup(bridge, p.getString("tv", null), p.getString("pairing_key", null))
    }

    private val screen = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (i.action == Intent.ACTION_SCREEN_ON) app?.let { startLoop(it) } else { stopLoop(); clear() }
        }
    }

    private fun unwatch(c: Context) {
        if (watching) { try { c.unregisterReceiver(screen) } catch (e: Exception) {}; watching = false }
    }

    private fun awake(c: Context) = (c.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive

    // ---------------------------------------------------------------- asking the bridge

    private fun startLoop(c: Context) {
        if (turn != null) return
        val s = setup(c) ?: return
        turn = Loop(s).also { Thread(it, "couchtv-notices").apply { isDaemon = true }.start() }
    }

    private fun stopLoop() {
        val t = turn ?: return
        turn = null
        t.stop()
    }

    private class Loop(private val s: Setup) : Runnable {
        private val lock = Object()
        private var conn: HttpURLConnection? = null
        private var stopped = false

        fun stop() {
            val c = synchronized(lock) { stopped = true; lock.notifyAll(); conn }
            if (c != null) Thread { runCatching { c.disconnect() } }.start()   // closing a socket is network work
        }

        private fun pause(ms: Long) {
            val until = System.nanoTime() + ms * 1_000_000
            synchronized(lock) {
                while (!stopped) {
                    val left = (until - System.nanoTime()) / 1_000_000
                    if (left <= 0) return
                    lock.wait(left)
                }
            }
        }

        override fun run() {
            var cursor: Long? = null
            var fails = 0
            while (turn === this) {
                var status = 0
                var got: NoticeRules.Answer? = null
                try {
                    val c = URL(NoticeRules.address(s.bridge, s.tv, cursor)).openConnection() as HttpURLConnection
                    synchronized(lock) { if (stopped) return; conn = c }
                    try {
                        c.connectTimeout = 6_000
                        c.readTimeout = (NoticeRules.WAIT_S + 10) * 1_000
                        c.instanceFollowRedirects = false   // the key goes to the bridge and nowhere else
                        if (!s.key.isNullOrEmpty()) c.setRequestProperty("Authorization", "Bearer ${s.key}")
                        status = c.responseCode
                        if (status == 200) got = NoticeRules.read(c.inputStream.bufferedReader().use { it.readText() })
                    } finally {
                        synchronized(lock) { conn = null }
                        c.disconnect()
                    }
                } catch (e: Exception) {
                    // the bridge is restarting, or Wi-Fi is not up yet: asked again below
                }
                if (turn !== this) return
                val a = got
                if (a != null) {
                    fails = 0
                    cursor = a.cursor
                    if (a.notices.isNotEmpty()) main.post { if (turn === this) { waiting.addAll(a.notices); next() } }
                } else {
                    if (fails == 0) Log.w(TAG, "the bridge did not answer (status $status)")
                    pause(NoticeRules.pauseMs(status, fails++))
                }
            }
        }
    }

    // ---------------------------------------------------------------- the card

    private val later = Runnable { next() }
    private val timeUp = Runnable { hide() }

    private fun next() {
        main.removeCallbacks(later)
        val c = app ?: return
        if (card != null || waiting.isEmpty()) return
        if (Doorbell.showing()) { main.postDelayed(later, BUSY_MS); return }   // same corner: the door goes first
        show(c, waiting.removeFirst())
    }

    private fun clear() {
        main.removeCallbacks(later)
        waiting.clear()
        hide()
    }

    private fun show(c: Context, n: Notice) {
        if (!Settings.canDrawOverlays(c)) {
            Log.w(TAG, "no card: display over other apps is not allowed (apply.sh allows it)")
            waiting.clear()
            return
        }
        val wm = c.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val m = c.resources.displayMetrics
        val dp = m.density
        val w = (maxOf(m.widthPixels, m.heightPixels) * 0.27f).toInt()

        val box = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply { setColor(Color.parseColor("#FA131614")); cornerRadius = 18 * dp; setStroke(maxOf(1, dp.toInt()), Color.parseColor("#33F2EAD8")) }
            setPadding((20 * dp).toInt(), (14 * dp).toInt(), (20 * dp).toInt(), (16 * dp).toInt())
        }
        if (n.title.isNotEmpty()) box.addView(TextView(c).apply {
            text = n.title
            setTextColor(Color.parseColor("#F2EAD8")); textSize = 18f
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            maxLines = 2; ellipsize = TextUtils.TruncateAt.END
        })
        box.addView(TextView(c).apply {
            text = n.text
            setTextColor(Color.parseColor(if (n.title.isEmpty()) "#F2EAD8" else "#D0C9BA")); textSize = 16f
            maxLines = 7; ellipsize = TextUtils.TruncateAt.END
        })
        @Suppress("DEPRECATION")
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else WindowManager.LayoutParams.TYPE_PHONE
        // not focusable: the remote stays with the app underneath. Not FLAG_NOT_TOUCHABLE: Android 12 and newer
        // draws such a window at most 80 percent solid, and the words of the app showed through the card
        val lp = WindowManager.LayoutParams(w, WindowManager.LayoutParams.WRAP_CONTENT, type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.END
            x = (m.widthPixels * 0.042f).toInt()    // inside the TV's safe area
            y = (m.heightPixels * 0.056f).toInt()
        }
        try { wm.addView(box, lp) } catch (e: Exception) { Log.w(TAG, "no card: ${e.message}"); main.post(later); return }
        card = box
        box.alpha = 0f
        box.animate().alpha(1f).setDuration(300).start()
        main.postDelayed(timeUp, n.seconds * 1_000L)
    }

    private fun hide() {
        main.removeCallbacks(timeUp)
        val v = card ?: return
        val c = app ?: return
        v.animate().alpha(0f).setDuration(250).start()
        // by the clock, not the animation's end: with the screen off an animation may never end
        main.postDelayed({
            try { (c.getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeViewImmediate(v) } catch (e: Exception) {}
            if (card === v) card = null
            next()
        }, 280)
    }
}
