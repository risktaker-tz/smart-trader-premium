package site.dsmarttraders.premium;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Bundle;

public final class MainActivity extends Activity {
    private static final Uri HOME = Uri.parse("https://dsmarttraders.com/premium/");

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (launch("com.android.chrome")) return;
        Intent selector = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER);
        ResolveInfo preferred = getPackageManager().resolveActivity(selector, 0);
        if (preferred != null && preferred.activityInfo != null &&
            !"android".equals(preferred.activityInfo.packageName) && launch(preferred.activityInfo.packageName)) return;
        for (ResolveInfo browser : getPackageManager().queryIntentActivities(selector, 0)) {
            if (browser.activityInfo != null && launch(browser.activityInfo.packageName)) return;
        }
        new AlertDialog.Builder(this)
            .setTitle("Browser required")
            .setMessage("Install or enable Chrome or another browser to open Smart Traders Premium.")
            .setPositiveButton(android.R.string.ok, (dialog, which) -> finish())
            .setOnDismissListener(dialog -> finish()).show();
    }

    private boolean launch(String browserPackage) {
        Intent intent = new Intent(Intent.ACTION_VIEW, HOME).setPackage(browserPackage);
        Bundle extras = new Bundle();
        extras.putBinder("android.support.customtabs.extra.SESSION", null);
        extras.putInt("android.support.customtabs.extra.TOOLBAR_COLOR", 0xfff0e8d8);
        extras.putInt("android.support.customtabs.extra.TITLE_VISIBILITY", 1);
        intent.putExtras(extras);
        try {
            startActivity(intent);
            finish();
            return true;
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            return false;
        }
    }
}
