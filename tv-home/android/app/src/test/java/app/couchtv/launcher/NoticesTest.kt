package app.couchtv.launcher

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NoticesTest {
    @Test fun offUnlessTheSettingsSayOn() {
        assertTrue(NoticeRules.on("""{"home":{"notifications":true}}"""))
        for (c in listOf(null, "", "not json", "{}", """{"home":{}}""", """{"home":{"notifications":false}}""")) assertFalse("$c", NoticeRules.on(c))
    }

    @Test fun theFirstRequestHasNoCursorAndDoesNotWait() {
        assertEquals("http://h:5400/api/notify", NoticeRules.address("http://h:5400/", null, null))
        assertEquals("http://h:5400/api/notify?tv=bedroom&after=7&wait=25", NoticeRules.address("http://h:5400", "bedroom", 7))
    }

    @Test fun readsNoticesAndTheCursor() {
        val a = NoticeRules.read("""{"ok":true,"cursor":9,"notices":[{"id":8,"title":"Laundry","text":"Done","seconds":900},{"id":9,"title":"","text":"  "}]}""")!!
        assertEquals(9L, a.cursor)
        assertEquals(listOf(Notice("Laundry", "Done", 60)), a.notices)
        assertEquals(0, NoticeRules.read("""{"ok":true,"cursor":9,"notices":[]}""")!!.notices.size)
    }

    @Test fun anythingElseIsNotAnAnswer() {
        for (b in listOf("", "<html>", "{}", """{"ok":false,"cursor":1}""", """{"ok":true}""")) assertNull(b, NoticeRules.read(b))
    }

    @Test fun waitsLongerAfterARefusalThanAfterARestart() {
        assertEquals(2_000L, NoticeRules.pauseMs(0, 0))
        assertEquals(60_000L, NoticeRules.pauseMs(0, 40))
        assertEquals(300_000L, NoticeRules.pauseMs(401, 0))
        assertEquals(300_000L, NoticeRules.pauseMs(404, 0))
    }
}
