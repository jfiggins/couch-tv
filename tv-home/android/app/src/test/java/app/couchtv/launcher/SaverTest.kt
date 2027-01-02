package app.couchtv.launcher

import android.view.KeyEvent
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SaverTest {
    @Test fun knowsWhenItIsTheChosenOne() {
        val p = "app.couchtv.launcher"
        assertTrue(Saver.isOurs("$p/.Saver", p))
        assertTrue(Saver.isOurs("$p/$p.Saver,com.android.dreams.basic/.Colors", p))
        assertFalse(Saver.isOurs("com.google.android.apps.tv.dreamx/.service.Backdrop", p))
        assertFalse(Saver.isOurs(null, p))
        assertFalse(Saver.isOurs("null", p))
    }

    @Test fun volumeAndMusicButtonsLeaveItUp() {
        assertTrue(Saver.staysFor(KeyEvent.KEYCODE_VOLUME_UP))
        assertTrue(Saver.staysFor(KeyEvent.KEYCODE_MEDIA_NEXT))
        assertFalse(Saver.staysFor(KeyEvent.KEYCODE_DPAD_CENTER))
        assertFalse(Saver.staysFor(KeyEvent.KEYCODE_BACK))
    }
}
