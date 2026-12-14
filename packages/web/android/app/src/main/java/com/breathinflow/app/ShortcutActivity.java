package com.breathinflow.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

/** Forwards a launcher shortcut to the running app without clearing its task. */
public class ShortcutActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri practice = getIntent().getData();
        if (savedInstanceState == null && practice != null) {
            startActivity(
                new Intent(Intent.ACTION_VIEW, practice, this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            );
        }
        // A NoDisplay activity must finish before it resumes.
        finish();
    }
}
