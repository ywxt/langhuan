import 'dart:convert';

import '../src/rust/api/types.dart';

extension ParagraphIdStringExt on ParagraphId {
  String? get sourceId => switch (original) {
    OriginalParagraphId_Source(:final field0) => field0,
    _ => null,
  };

  String toStringValue() => jsonEncode({
    'original': switch (original) {
      OriginalParagraphId_Source(:final field0) => {
        'kind': 'source',
        'value': field0,
      },
      OriginalParagraphId_Generated(:final field0) => {
        'kind': 'generated',
        'value': field0,
      },
    },
    'path': path.map((p) => p.index).toList(),
  });
}

ParagraphId? paragraphIdFromString(String value) {
  try {
    final map = jsonDecode(value) as Map<String, dynamic>;
    final raw = map['original'] as Map<String, dynamic>;
    final original = switch (raw['kind']) {
      'source' => OriginalParagraphId.source(raw['value'] as String),
      'generated' => OriginalParagraphId.generated(raw['value'] as int),
      _ => throw const FormatException('unknown paragraph identity'),
    };
    return ParagraphId(
      original: original,
      path: (map['path'] as List)
          .map((i) => ParagraphPathIndex(index: i as int))
          .toList(),
    );
  } catch (_) {
    return null;
  }
}

bool sameOriginalParagraph(String left, String right) {
  if (left == right) return true;
  final a = paragraphIdFromString(left)?.original;
  final b = paragraphIdFromString(right)?.original;
  return a != null && b != null && a == b;
}
