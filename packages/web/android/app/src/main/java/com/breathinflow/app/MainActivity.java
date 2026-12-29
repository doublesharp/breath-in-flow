package com.breathinflow.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Android keeps the launch intent, so a shortcut would start again when the
        // activity is recreated or reopened from Recents.
        Intent intent = getIntent();
        Uri data = intent.getData();
        boolean reopened =
            savedInstanceState != null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (reopened && data != null && "breathinflow".equals(data.getScheme())) {
            intent.setData(null);
        }
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri data = intent != null ? intent.getData() : null;
        if (data != null && "breathinflow".equals(data.getScheme()) && bridge != null && bridge.getWebView() != null) {
            String currentUrl = bridge.getWebView().getUrl();
            String currentPath = currentUrl != null ? Uri.parse(currentUrl).getPath() : null;
            if (currentPath != null && currentPath.endsWith("/privacy.html")) {
                bridge.getWebView().loadUrl(bridge.getLocalUrl());
            }
        }
    }
}
