import 'package:meta/meta.dart';

import '../../src/rust/api/types.dart' show VersionChange;

@immutable
class FeedPreviewModel {
  const FeedPreviewModel({
    required this.requestId,
    required this.id,
    required this.name,
    required this.version,
    required this.baseUrl,
    required this.accessDomains,
    required this.versionChange,
    required this.script,
    this.author,
    this.description,
    this.currentVersion,
    this.contentMatchesInstalled = false,
  });

  final String requestId;
  final String id;
  final String name;
  final String version;
  final String? author;
  final String? description;
  final String baseUrl;
  final List<String> accessDomains;
  final String? currentVersion;
  final bool contentMatchesInstalled;

  /// How [version] relates to the installed [currentVersion].
  final VersionChange versionChange;

  /// The full script text this preview would install — surfaced by the
  /// pre-install audit viewer.
  final String script;
}
