import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../domain/reader_position.dart';
import '../../shared/theme/app_theme.dart';

enum ReaderThemeMode { system, light, dark, sepia, custom }

@immutable
class ReaderCustomTheme {
  const ReaderCustomTheme({
    this.background = const Color(0xFFF7F2E8),
    this.foreground = const Color(0xFF302A22),
    this.accent = const Color(0xFF7A5C3E),
  });

  final Color background;
  final Color foreground;
  final Color accent;

  ReaderCustomTheme copyWith({
    Color? background,
    Color? foreground,
    Color? accent,
  }) => ReaderCustomTheme(
    background: background ?? this.background,
    foreground: foreground ?? this.foreground,
    accent: accent ?? this.accent,
  );
}

class ReaderSettingsState {
  static const minFontScale = 0.5;
  static const maxFontScale = 3.0;

  const ReaderSettingsState({
    this.fontScale = 1.0,
    this.fontFamily,
    this.customFontFilePath,
    this.letterSpacing = 0.0,
    this.paragraphSpacing = 16.0,
    this.lineHeight = 1.8,
    this.themeMode = ReaderThemeMode.system,
    this.customTheme = const ReaderCustomTheme(),
    this.pageMode = ReaderPageMode.horizontal,
    this.showComments = true,
  });

  final double fontScale;
  final String? fontFamily;
  final String? customFontFilePath;
  String? get customFontDisplayName =>
      customFontFilePath?.replaceAll('\\', '/').split('/').last;
  final double letterSpacing;
  final double paragraphSpacing;
  final double lineHeight;
  final ReaderThemeMode themeMode;
  final ReaderCustomTheme customTheme;
  final ReaderPageMode pageMode;

  /// Whether the reader shows paragraph-comment badges and the tap-to-open
  /// behaviour on commented paragraphs. Only applies to feeds with comment
  /// support; explicit entries (toolbar button, long-press menu) stay.
  final bool showComments;

  ReaderSettingsState copyWith({
    double? fontScale,
    String? Function()? fontFamily,
    String? Function()? customFontFilePath,
    double? letterSpacing,
    double? paragraphSpacing,
    double? lineHeight,
    ReaderThemeMode? themeMode,
    ReaderCustomTheme? customTheme,
    ReaderPageMode? pageMode,
    bool? showComments,
  }) {
    return ReaderSettingsState(
      fontScale: fontScale ?? this.fontScale,
      fontFamily: fontFamily != null ? fontFamily() : this.fontFamily,
      customFontFilePath: customFontFilePath != null
          ? customFontFilePath()
          : this.customFontFilePath,
      letterSpacing: letterSpacing ?? this.letterSpacing,
      paragraphSpacing: paragraphSpacing ?? this.paragraphSpacing,
      lineHeight: lineHeight ?? this.lineHeight,
      themeMode: themeMode ?? this.themeMode,
      customTheme: customTheme ?? this.customTheme,
      pageMode: pageMode ?? this.pageMode,
      showComments: showComments ?? this.showComments,
    );
  }
}

class ReaderSettingsNotifier extends Notifier<ReaderSettingsState> {
  static const _kFontScale = 'reader.fontScale';
  static const _kCustomFontFilePath = 'reader.customFontFilePath';
  static const _kLetterSpacing = 'reader.letterSpacing';
  static const _kParagraphSpacing = 'reader.paragraphSpacing';
  static const _kLineHeight = 'reader.lineHeight';
  static const _kThemeMode = 'reader.themeMode';
  static const _kCustomThemeBackground = 'reader.customTheme.background';
  static const _kCustomThemeForeground = 'reader.customTheme.foreground';
  static const _kCustomThemeAccent = 'reader.customTheme.accent';
  static const _kPageMode = 'reader.pageMode';
  static const _kShowComments = 'reader.showComments';

  /// Font families registered this session, by source file path. The
  /// engine cannot unload a `FontLoader` registration, so re-picking or
  /// restoring the same file must reuse its family instead of stacking
  /// another copy of the font data onto the process.
  static final Map<String, String> _fontFamiliesByPath = {};
  int _stateRevision = 0;
  Future<void> _persistQueue = Future<void>.value();

  @override
  ReaderSettingsState build() {
    _restoreFromStorage();
    return const ReaderSettingsState();
  }

  void setFontScale(double fontScale) {
    _stateRevision++;
    state = state.copyWith(
      fontScale: fontScale.clamp(
        ReaderSettingsState.minFontScale,
        ReaderSettingsState.maxFontScale,
      ),
    );
    _persistState();
  }

  Future<void> loadFontFromFile(String filePath) async {
    await _loadFontFromFile(filePath, persist: true);
  }

  Future<void> _loadFontFromFile(
    String filePath, {
    required bool persist,
  }) async {
    final trimmed = filePath.trim();
    if (trimmed.isEmpty) return;

    // Already registered this session: reuse the family (see
    // [_fontFamiliesByPath] for why re-registering is not an option).
    final family = _fontFamiliesByPath[trimmed] ?? await _registerFont(trimmed);
    _stateRevision++;
    state = state.copyWith(
      fontFamily: () => family,
      customFontFilePath: () => trimmed,
    );
    if (persist) await _persistState();
  }

  Future<String> _registerFont(String path) async {
    final file = File(path);
    final bytes = await file.readAsBytes();
    if (bytes.isEmpty) {
      throw StateError('Selected font file is empty');
    }

    final family = 'user_font_${DateTime.now().microsecondsSinceEpoch}';
    final loader = FontLoader(family)
      ..addFont(Future<ByteData>.value(ByteData.sublistView(bytes)));
    await loader.load();
    return _fontFamiliesByPath[path] = family;
  }

  void clearCustomFont() {
    _stateRevision++;
    state = state.copyWith(
      fontFamily: () => null,
      customFontFilePath: () => null,
    );
    _persistState();
  }

  void setLetterSpacing(double letterSpacing) {
    _stateRevision++;
    state = state.copyWith(letterSpacing: letterSpacing.clamp(0.0, 4.0));
    _persistState();
  }

  void setParagraphSpacing(double paragraphSpacing) {
    _stateRevision++;
    state = state.copyWith(paragraphSpacing: paragraphSpacing.clamp(4.0, 32.0));
    _persistState();
  }

  void setLineHeight(double lineHeight) {
    _stateRevision++;
    state = state.copyWith(lineHeight: lineHeight.clamp(1.2, 2.4));
    _persistState();
  }

  void setThemeMode(ReaderThemeMode mode) {
    _stateRevision++;
    state = state.copyWith(themeMode: mode);
    _persistState();
  }

  void setCustomTheme(ReaderCustomTheme theme) {
    _stateRevision++;
    state = state.copyWith(
      themeMode: ReaderThemeMode.custom,
      customTheme: theme,
    );
    _persistState();
  }

  void setPageMode(ReaderPageMode mode) {
    _stateRevision++;
    state = state.copyWith(pageMode: mode);
    _persistState();
  }

  void setShowComments(bool value) {
    _stateRevision++;
    state = state.copyWith(showComments: value);
    _persistState();
  }

  Future<void> _restoreFromStorage() async {
    final revision = _stateRevision;
    final prefs = await SharedPreferences.getInstance();

    // A user change made while SharedPreferences was opening is newer than
    // the stored snapshot. Applying the snapshot here would silently undo it.
    if (revision != _stateRevision) return;

    final fontScale = (prefs.getDouble(_kFontScale) ?? state.fontScale).clamp(
      ReaderSettingsState.minFontScale,
      ReaderSettingsState.maxFontScale,
    );
    final letterSpacing =
        (prefs.getDouble(_kLetterSpacing) ?? state.letterSpacing).clamp(
          0.0,
          4.0,
        );
    final paragraphSpacing =
        (prefs.getDouble(_kParagraphSpacing) ?? state.paragraphSpacing).clamp(
          4.0,
          32.0,
        );
    final lineHeight = (prefs.getDouble(_kLineHeight) ?? state.lineHeight)
        .clamp(1.2, 2.4);

    T restoredEnum<T extends Enum>(String key, List<T> values, T fallback) {
      final index = prefs.getInt(key);
      return index != null && index >= 0 && index < values.length
          ? values[index]
          : fallback;
    }

    final customTheme = ReaderCustomTheme(
      background: Color(
        prefs.getInt(_kCustomThemeBackground) ??
            state.customTheme.background.toARGB32(),
      ),
      foreground: Color(
        prefs.getInt(_kCustomThemeForeground) ??
            state.customTheme.foreground.toARGB32(),
      ),
      accent: Color(
        prefs.getInt(_kCustomThemeAccent) ??
            state.customTheme.accent.toARGB32(),
      ),
    );

    final storedFilePath = prefs.getString(_kCustomFontFilePath);

    state = state.copyWith(
      fontScale: fontScale,
      letterSpacing: letterSpacing,
      paragraphSpacing: paragraphSpacing,
      lineHeight: lineHeight,
      themeMode: restoredEnum(
        _kThemeMode,
        ReaderThemeMode.values,
        state.themeMode,
      ),
      customTheme: customTheme,
      pageMode: restoredEnum(_kPageMode, ReaderPageMode.values, state.pageMode),
      showComments: prefs.getBool(_kShowComments) ?? state.showComments,
      customFontFilePath: () => storedFilePath,
    );

    if (storedFilePath != null && storedFilePath.isNotEmpty) {
      try {
        await _loadFontFromFile(storedFilePath, persist: false);
      } catch (_) {
        clearCustomFont();
      }
    }
  }

  Future<void> _persistState() async {
    _persistQueue = _persistQueue.then((_) => _writeState());
    await _persistQueue;
  }

  Future<void> _writeState() async {
    final snapshot = state;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setDouble(_kFontScale, snapshot.fontScale);

    final customPath = snapshot.customFontFilePath;
    if (customPath == null || customPath.isEmpty) {
      await prefs.remove(_kCustomFontFilePath);
    } else {
      await prefs.setString(_kCustomFontFilePath, customPath);
    }

    await prefs.setDouble(_kLetterSpacing, snapshot.letterSpacing);
    await prefs.setDouble(_kParagraphSpacing, snapshot.paragraphSpacing);
    await prefs.setDouble(_kLineHeight, snapshot.lineHeight);
    await prefs.setInt(_kThemeMode, snapshot.themeMode.index);
    await prefs.setInt(
      _kCustomThemeBackground,
      snapshot.customTheme.background.toARGB32(),
    );
    await prefs.setInt(
      _kCustomThemeForeground,
      snapshot.customTheme.foreground.toARGB32(),
    );
    await prefs.setInt(
      _kCustomThemeAccent,
      snapshot.customTheme.accent.toARGB32(),
    );
    await prefs.setInt(_kPageMode, snapshot.pageMode.index);
    await prefs.setBool(_kShowComments, snapshot.showComments);
  }
}

final readerSettingsProvider =
    NotifierProvider<ReaderSettingsNotifier, ReaderSettingsState>(
      ReaderSettingsNotifier.new,
    );

ThemeData resolveReaderTheme(
  ThemeData base,
  ReaderThemeMode mode, {
  Brightness? systemBrightness,
  ReaderCustomTheme customTheme = const ReaderCustomTheme(),
}) {
  return switch (mode) {
    ReaderThemeMode.system => switch (systemBrightness) {
      Brightness.light => LanghuanTheme.light(),
      Brightness.dark => LanghuanTheme.dark(),
      null => base,
    },
    ReaderThemeMode.light => LanghuanTheme.light(),
    ReaderThemeMode.dark => LanghuanTheme.dark(),
    ReaderThemeMode.sepia => _sepiaTheme(),
    ReaderThemeMode.custom => _customTheme(customTheme),
  };
}

ThemeData _sepiaTheme() => _customTheme(
  const ReaderCustomTheme(
    background: Color(0xFFF3E9D2),
    foreground: Color(0xFF4A3B2A),
    accent: Color(0xFF8A5A2B),
  ),
);

ThemeData _customTheme(ReaderCustomTheme custom) {
  final brightness = custom.background.computeLuminance() > 0.35
      ? Brightness.light
      : Brightness.dark;
  final scheme =
      ColorScheme.fromSeed(
        seedColor: custom.accent,
        brightness: brightness,
      ).copyWith(
        primary: custom.accent,
        surface: custom.background,
        surfaceContainerLowest: custom.background,
        surfaceContainerLow: Color.lerp(
          custom.background,
          custom.foreground,
          0.03,
        ),
        surfaceContainer: Color.lerp(
          custom.background,
          custom.foreground,
          0.06,
        ),
        surfaceContainerHigh: Color.lerp(
          custom.background,
          custom.foreground,
          0.09,
        ),
        surfaceContainerHighest: Color.lerp(
          custom.background,
          custom.foreground,
          0.12,
        ),
        onSurface: custom.foreground,
        onSurfaceVariant: Color.lerp(
          custom.foreground,
          custom.background,
          0.25,
        ),
      );

  final theme = LanghuanTheme.fromColorScheme(scheme);
  final coloredTextTheme = theme.textTheme.apply(
    bodyColor: custom.foreground,
    displayColor: custom.foreground,
  );
  final normalizedTextTheme = LanghuanTheme.interpolatableTextTheme(
    coloredTextTheme,
  );
  return theme.copyWith(
    scaffoldBackgroundColor: custom.background,
    textTheme: normalizedTextTheme,
  );
}
