import 'package:flutter/foundation.dart';

import '../../../domain/reader_position.dart';
import 'reader_types.dart';

class ReaderController extends ChangeNotifier {
  // ─ Jump command (parent → content manager) ─────────────────────────────

  ReaderPosition? _pendingJump;
  ReaderPosition? get pendingJump => _pendingJump;

  void jumpTo({
    required String chapterId,
    String paragraphId = '',
    int charOffset = 0,
  }) {
    _pendingJump = ReaderPosition(
      chapterId: chapterId,
      paragraphId: paragraphId,
      charOffset: charOffset,
    );
    notifyListeners();
  }

  /// Rendering adapters expose visibility and cancel deferred positioning.
  bool Function(String chapterId, String paragraphId)? isParagraphVisible;
  VoidCallback? onCancelPendingNavigation;

  void cancelPendingNavigation() {
    consumeJump();
    onCancelPendingNavigation?.call();
  }

  ReaderPosition? consumeJump() {
    final jump = _pendingJump;
    _pendingJump = null;
    return jump;
  }

  // ─ Chapter result (parent → content manager) ───────────────────────────

  ({String chapterId, ChapterLoadState state})? _pendingChapterState;

  /// Publish the result of an explicit refresh without fetching it again.
  void updateChapter(String chapterId, ChapterLoadState state) {
    _pendingChapterState = (chapterId: chapterId, state: state);
    notifyListeners();
  }

  ({String chapterId, ChapterLoadState state})? consumeChapterUpdate() {
    final value = _pendingChapterState;
    _pendingChapterState = null;
    return value;
  }

  // ─ Position reporting (content manager → parent) ───────────────────────

  /// Publishes the visible position to the reader screen.
  ValueChanged<ReaderPosition>? onPositionChanged;
}
