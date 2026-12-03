package in.hostelrr.app;

import com.getcapacitor.BridgeActivity;
import in.hostelrr.app.auth.SecureAuthStoragePlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(SecureAuthStoragePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
