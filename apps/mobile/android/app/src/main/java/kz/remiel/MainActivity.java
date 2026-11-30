package kz.remiel;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private volatile boolean resumed;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppearancePlugin.class);
        registerPlugin(CellSignalPlugin.class);
        registerPlugin(ObdTransportPlugin.class);
        registerPlugin(TripAgentPlugin.class);
        registerPlugin(OutboxPlugin.class);
        registerPlugin(EmbedderPlugin.class);
        registerPlugin(LlmRuntimePlugin.class);
        registerPlugin(ModelStorePlugin.class);
        registerPlugin(SmsHandoffPlugin.class);
        registerPlugin(SecretStorePlugin.class);
        registerPlugin(MobilePermissionsPlugin.class);
        super.onCreate(savedInstanceState);
        // Range reads for packaged PMTiles archives (see TileRangeClient).
        bridge.setWebViewClient(new TileRangeClient(bridge));
    }

    @Override
    public void onResume() {
        super.onResume();
        resumed = true;
        TripAgentService.resumeIfActive(this);
    }

    @Override
    public void onPause() {
        resumed = false;
        super.onPause();
    }

    /** Not `isResumed()`: Activity.isResumed() is final on current Android and crashes class loading. */
    public boolean isOnScreen() {
        return resumed;
    }
}
