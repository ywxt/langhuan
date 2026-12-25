import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:langhuan/domain/reader_position.dart';
import 'package:langhuan/features/bookshelf/reader_settings_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('custom font labels come from the file path', () {
    for (final path in ['/fonts/book.ttf', r'C:\fonts\book.ttf']) {
      final settings = ReaderSettingsState(customFontFilePath: path);
      expect(settings.customFontDisplayName, 'book.ttf');
      expect(
        settings.copyWith(customFontFilePath: () => null).customFontDisplayName,
        isNull,
      );
    }
  });

  test('retired font presets and invalid mode indices are ignored', () async {
    SharedPreferences.setMockInitialValues({
      'reader.fontFamily': 'serif',
      'reader.customFontDisplayName': 'stale.ttf',
      'reader.pageMode': -1,
      'reader.themeMode': 999,
    });
    final container = ProviderContainer();
    addTearDown(container.dispose);
    container.read(readerSettingsProvider);
    await Future<void>.delayed(Duration.zero);
    final settings = container.read(readerSettingsProvider);
    expect(settings.fontFamily, isNull);
    expect(settings.customFontDisplayName, isNull);
    expect(settings.pageMode, ReaderPageMode.horizontal);
    expect(settings.themeMode, ReaderThemeMode.system);
  });

  test('page mode defaults to horizontal', () async {
    SharedPreferences.setMockInitialValues({});
    final container = ProviderContainer();
    addTearDown(container.dispose);

    // Touch the provider so build() (and its async restore) starts now.
    container.read(readerSettingsProvider);
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(
      container.read(readerSettingsProvider).pageMode,
      ReaderPageMode.horizontal,
    );
  });

  test('font scale changed during restore is not overwritten', () async {
    SharedPreferences.setMockInitialValues({'reader.fontScale': 1.25});
    final container = ProviderContainer();
    addTearDown(container.dispose);

    container.read(readerSettingsProvider);
    container.read(readerSettingsProvider.notifier).setFontScale(1.75);
    await Future<void>.delayed(const Duration(milliseconds: 100));

    expect(container.read(readerSettingsProvider).fontScale, 1.75);
    final restored = ProviderContainer();
    addTearDown(restored.dispose);
    restored.read(readerSettingsProvider);
    await Future<void>.delayed(const Duration(milliseconds: 100));
    expect(restored.read(readerSettingsProvider).fontScale, 1.75);
  });

  test('page mode change persists across containers', () async {
    SharedPreferences.setMockInitialValues({});
    final container = ProviderContainer();
    addTearDown(container.dispose);

    // Let the initial restore settle before changing anything.
    container.read(readerSettingsProvider);
    await Future<void>.delayed(const Duration(milliseconds: 50));

    container
        .read(readerSettingsProvider.notifier)
        .setPageMode(ReaderPageMode.vertical);
    // Let the async persist land.
    await Future<void>.delayed(const Duration(milliseconds: 50));

    // A fresh container restores from shared preferences.
    final restored = ProviderContainer();
    addTearDown(restored.dispose);
    restored.read(readerSettingsProvider);
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(
      restored.read(readerSettingsProvider).pageMode,
      ReaderPageMode.vertical,
    );
  });

  test('custom reader theme persists across containers', () async {
    SharedPreferences.setMockInitialValues({});
    final container = ProviderContainer();
    addTearDown(container.dispose);
    container.read(readerSettingsProvider);
    await Future<void>.delayed(const Duration(milliseconds: 50));

    const custom = ReaderCustomTheme(
      background: Color(0xFF161A20),
      foreground: Color(0xFFF4F4F0),
      accent: Color(0xFF315C8A),
    );
    container.read(readerSettingsProvider.notifier).setCustomTheme(custom);
    await Future<void>.delayed(const Duration(milliseconds: 50));

    final restored = ProviderContainer();
    addTearDown(restored.dispose);
    restored.read(readerSettingsProvider);
    await Future<void>.delayed(const Duration(milliseconds: 50));

    final settings = restored.read(readerSettingsProvider);
    expect(settings.themeMode, ReaderThemeMode.custom);
    expect(settings.customTheme.background, custom.background);
    expect(settings.customTheme.foreground, custom.foreground);
    expect(settings.customTheme.accent, custom.accent);

    final theme = resolveReaderTheme(
      ThemeData.light(),
      settings.themeMode,
      customTheme: settings.customTheme,
    );
    expect(theme.scaffoldBackgroundColor, custom.background);
    expect(theme.colorScheme.onSurface, custom.foreground);
    expect(theme.colorScheme.primary, custom.accent);
  });

  test('system reader theme follows platform brightness directly', () {
    final light = resolveReaderTheme(
      ThemeData.dark(),
      ReaderThemeMode.system,
      systemBrightness: Brightness.light,
    );
    final dark = resolveReaderTheme(
      ThemeData.light(),
      ReaderThemeMode.system,
      systemBrightness: Brightness.dark,
    );

    expect(light.brightness, Brightness.light);
    expect(dark.brightness, Brightness.dark);
  });
}
