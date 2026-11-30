package kz.remiel.mobilepoc;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local (non-npm) Kotlin plugins must be registered before super.onCreate().
        registerPlugin(CellSignalPlugin.class);
        registerPlugin(BtClassicPlugin.class);
        registerPlugin(OrtEmbedPlugin.class);
        registerPlugin(TripAgentPlugin.class);
        registerPlugin(LlmRuntimePlugin.class);
        registerPlugin(SmsHandoffPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
