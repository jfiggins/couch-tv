package app.couchtv.launcher

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.service.dreams.DreamService
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.net.URLEncoder

/**
 * The TV's screensaver: a dim page with the time, the date, the weather and the song (tv-home/web/own/saver.html).
 * Android starts it over whatever is in front, and any button ends it. The page comes from the bridge, so its look can
 * change with no new app; with the bridge off, the copy built into the app shows, without the weather.
 *
 * It does nothing until it is the TV's chosen screensaver: COUCH_SAVER=1 sh apply.sh.
 */
class Saver : DreamService() {
    private val main = Handler(Looper.getMainLooper())
    private var web: WebView? = null
    private var builtIn = false

    override fun onCreate() { super.onCreate(); up = true }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        isInteractive = false
        isFullscreen = true
        val w = try { WebView(this) } catch (e: Throwable) {
            Log.w(TAG, "no WebView: ${e.message}")
            setContentView(View(this).apply { setBackgroundColor(Color.BLACK) })
            return
        }
        web = w
        w.setBackgroundColor(Color.BLACK)
        w.isFocusable = false
        w.isVerticalScrollBarEnabled = false
        w.isHorizontalScrollBarEnabled = false
        w.settings.javaScriptEnabled = true
        w.settings.domStorageEnabled = true   // the home's photos (design.js)
        w.settings.textZoom = 100
        w.addJavascriptInterface(Page(applicationContext), "Saver")
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest) = true
            override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) { if (req.isForMainFrame) fallBack() }
            override fun onReceivedHttpError(view: WebView, req: WebResourceRequest, res: WebResourceResponse) { if (req.isForMainFrame) fallBack() }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                web = null
                view.destroy()
                finish()
                return true
            }
        }
        setContentView(w)
        val p = getSharedPreferences("home", Context.MODE_PRIVATE)
        val bridge = p.getString("bridge", null)
        if (bridge.isNullOrEmpty()) { fallBack(); return }
        val q = listOf("tv", "pairing_key").mapNotNull { k ->
            p.getString(k, null)?.takeIf { it.isNotEmpty() }?.let { (if (k == "tv") "tv=" else "key=") + URLEncoder.encode(it, "UTF-8") }
        }
        w.loadUrl(bridge.trimEnd('/') + "/tv/own/saver.html" + if (q.isEmpty()) "" else "?" + q.joinToString("&"))
    }

    private fun fallBack() {
        if (builtIn) return
        builtIn = true
        main.post { web?.loadUrl("file:///android_asset/www/tv/own/saver.html") }
    }

    override fun onDreamingStarted() {
        super.onDreamingStarted()
        web?.resumeTimers()   // the home stops every page's timers in this app as it goes behind (MainActivity.onPause)
    }

    /** Volume and the music buttons do their own job and leave the screensaver up. Any other button ends it. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean =
        if (staysFor(event.keyCode)) false else super.dispatchKeyEvent(event)

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        main.removeCallbacksAndMessages(null)
        web?.let {
            if (!MainActivity.isInFront()) it.pauseTimers()   // as the home left them
            it.destroy()
        }
        web = null
    }

    override fun onDestroy() { up = false; super.onDestroy() }

    /** What the page may ask the app. */
    class Page(private val c: Context) {
        @JavascriptInterface
        fun song(): String {
            val l = SpotifyMediaListener.instance ?: return "{}"
            l.lookAgain()
            return l.currentStateJson().apply { remove("art") }.toString()
        }

        /** Home settings made on this TV (app.js, ST_KEY). */
        @JavascriptInterface
        fun settings(): String = c.getSharedPreferences("page", Context.MODE_PRIVATE).getString("tvhome.settings", null) ?: "{}"
    }

    companion object {
        private const val TAG = "couchtv.saver"

        /** On screen now. Its window carries this app's name, and must not count as the home in front (FireWatch). */
        @Volatile var up = false
            private set

        /** Is this the screensaver the TV starts? */
        fun chosen(c: Context): Boolean = try {
            Settings.Secure.getInt(c.contentResolver, "screensaver_enabled", 1) != 0 &&
                isOurs(Settings.Secure.getString(c.contentResolver, "screensaver_components"), c.packageName)
        } catch (e: Exception) { false }

        internal fun isOurs(components: String?, pkg: String): Boolean {
            val first = components?.split(",")?.firstOrNull()?.trim() ?: return false
            return first == "$pkg/.Saver" || first == "$pkg/app.couchtv.launcher.Saver"
        }

        internal fun staysFor(key: Int): Boolean = when (key) {
            KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent.KEYCODE_VOLUME_MUTE,
            KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.KEYCODE_MEDIA_PREVIOUS -> true
            else -> false
        }
    }
}
