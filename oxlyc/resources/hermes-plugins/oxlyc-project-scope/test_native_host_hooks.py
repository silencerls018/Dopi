"""Run the real Hermes turn/dispatch hooks across its native plugin-host boundary."""
import test_native_hooks as native


class NativeHostHookIntegrationTests(native.NativeHookIntegrationTests):
    def setUp(self):
        super().setUp()
        for home in self.profiles.values():
            config = home / 'config.yaml'
            config.write_text(config.read_text(encoding='utf-8').replace(
                'plugins:\n', 'plugins:\n  isolation: host\n'), encoding='utf-8')

    def load_profile(self, profile):
        manager = super().load_profile(profile)
        # Windows retains the host's cwd until the child exits; close our own
        # isolated host before TemporaryDirectory cleanup, not the user's host.
        self.addCleanup(manager._plugin_host_instance.shutdown)
        return manager
