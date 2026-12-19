import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import '../../../l10n/app_localizations.dart';
import '../../../shared/theme/app_theme.dart';
import '../../../shared/utils/errors.dart';
import '../../../shared/widgets/loading.dart';
import '../../../src/rust/api/types.dart' show VersionChange;
import '../feed_preview_model.dart';
import 'feed_security_warning.dart';
import 'script_audit_page.dart';

// ---------------------------------------------------------------------------
// URL text field
// ---------------------------------------------------------------------------

/// Text field for entering a feed script URL.
class UrlInputContent extends StatelessWidget {
  const UrlInputContent({
    super.key,
    required this.controller,
    required this.l10n,
    required this.onSubmit,
  });

  final TextEditingController controller;
  final AppLocalizations l10n;
  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 360,
      child: TextField(
        controller: controller,
        decoration: InputDecoration(
          hintText: l10n.addFeedUrlHint,
          prefixIcon: const Icon(Icons.link_rounded),
        ),
        keyboardType: TextInputType.url,
        autofillHints: const [AutofillHints.url],
        autofocus: true,
        onSubmitted: (_) => onSubmit(),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Loading / installing spinner
// ---------------------------------------------------------------------------

/// Centered spinner shown while loading or installing a feed.
class LoadingContent extends StatelessWidget {
  const LoadingContent({super.key});

  @override
  Widget build(BuildContext context) {
    return const SizedBox(
      width: 300,
      height: 100,
      child: Center(child: LanghuanSpinner()),
    );
  }
}

// ---------------------------------------------------------------------------
// Feed preview card
// ---------------------------------------------------------------------------

/// Displays feed metadata (name, version, author, domains) before install.
class FeedPreviewContent extends StatelessWidget {
  const FeedPreviewContent({
    super.key,
    required this.preview,
    required this.colorScheme,
    required this.l10n,
  });

  final FeedPreviewModel preview;
  final ColorScheme colorScheme;
  final AppLocalizations l10n;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return SizedBox(
      width: 360,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // ── Name + version ──
          Row(
            children: [
              Expanded(
                child: Text(preview.name, style: theme.textTheme.titleMedium),
              ),
              const SizedBox(width: LanghuanTheme.spaceSm),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: LanghuanTheme.spaceSm,
                  vertical: LanghuanTheme.spaceXs,
                ),
                decoration: BoxDecoration(
                  color: colorScheme.surfaceContainer,
                  borderRadius: LanghuanTheme.borderRadiusSm,
                ),
                child: Text(
                  'v${preview.version}',
                  style: theme.textTheme.labelMedium,
                ),
              ),
            ],
          ),
          // ── Version change banner ──
          const SizedBox(height: LanghuanTheme.spaceSm),
          _VersionChangeBanner(
            preview: preview,
            colorScheme: colorScheme,
            theme: theme.textTheme,
            l10n: l10n,
          ),
          if (preview.author != null) ...[
            const SizedBox(height: LanghuanTheme.spaceXs),
            Text(
              preview.author!,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
              ),
            ),
          ],
          const SizedBox(height: LanghuanTheme.spaceMd),
          const FeedSecurityWarning(),
          const SizedBox(height: LanghuanTheme.spaceSm),
          // The security warning asks the user to trust the source; this
          // lets them verify it first — the viewer shows exactly the text
          // an install would persist and run.
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              onPressed: () => Navigator.of(context, rootNavigator: true).push(
                MaterialPageRoute<void>(
                  fullscreenDialog: true,
                  builder: (_) => ScriptAuditPage(
                    script: preview.script,
                    name: preview.name,
                    version: preview.version,
                  ),
                ),
              ),
              icon: const Icon(Icons.code_rounded, size: 18),
              label: Text(
                l10n.addFeedAuditAction(
                  formatScriptSize(utf8.encode(preview.script).length),
                ),
              ),
            ),
          ),
          const SizedBox(height: LanghuanTheme.spaceMd),
          Divider(color: colorScheme.outline),
          const SizedBox(height: LanghuanTheme.spaceMd),
          // ── Base URL ──
          Row(
            children: [
              Icon(Icons.link, size: 14, color: colorScheme.onSurfaceVariant),
              const SizedBox(width: LanghuanTheme.spaceXs),
              Expanded(
                child: Text(
                  preview.baseUrl,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
          const SizedBox(height: LanghuanTheme.spaceMd),
          // ── Domain access ──
          Text(
            l10n.addFeedAllowedDomains,
            style: theme.textTheme.labelMedium?.copyWith(
              color: colorScheme.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: LanghuanTheme.spaceSm),
          if (preview.accessDomains.isEmpty)
            Text(
              l10n.addFeedNoDomainRestriction,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
                fontStyle: FontStyle.italic,
              ),
            )
          else
            Wrap(
              spacing: LanghuanTheme.spaceSm,
              runSpacing: LanghuanTheme.spaceXs,
              children: preview.accessDomains
                  .map(
                    (d) => Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: LanghuanTheme.spaceSm,
                        vertical: LanghuanTheme.spaceXs,
                      ),
                      decoration: BoxDecoration(
                        color: colorScheme.secondaryContainer,
                        borderRadius: LanghuanTheme.borderRadiusSm,
                      ),
                      child: Text(d, style: theme.textTheme.labelMedium),
                    ),
                  )
                  .toList(),
            ),
          // ── Description ──
          if (preview.description != null) ...[
            const SizedBox(height: LanghuanTheme.spaceMd),
            Text(
              preview.description!,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Version change banner
// ---------------------------------------------------------------------------

/// Banner stating how the previewed version relates to the installed one.
class _VersionChangeBanner extends StatelessWidget {
  const _VersionChangeBanner({
    required this.preview,
    required this.colorScheme,
    required this.theme,
    required this.l10n,
  });

  final FeedPreviewModel preview;
  final ColorScheme colorScheme;
  final TextTheme theme;
  final AppLocalizations l10n;

  @override
  Widget build(BuildContext context) {
    final from = preview.currentVersion ?? '';
    final to = preview.version;

    final (text, background, foreground) = switch (preview.versionChange) {
      VersionChange.new_ => (
        l10n.addFeedBadgeNew,
        colorScheme.secondaryContainer,
        colorScheme.onSecondaryContainer,
      ),
      VersionChange.upgrade => (
        l10n.addFeedIsUpgrade(from, to),
        colorScheme.tertiaryContainer,
        colorScheme.onTertiaryContainer,
      ),
      VersionChange.downgrade => (
        l10n.addFeedIsDowngrade(from, to),
        colorScheme.errorContainer,
        colorScheme.onErrorContainer,
      ),
      VersionChange.same => (
        l10n.addFeedIsSame,
        colorScheme.surfaceContainerHighest,
        colorScheme.onSurfaceVariant,
      ),
      VersionChange.unknown => (
        l10n.addFeedVersionUnknown(from, to),
        colorScheme.surfaceContainerHighest,
        colorScheme.onSurfaceVariant,
      ),
    };

    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: LanghuanTheme.spaceSm,
        vertical: LanghuanTheme.spaceXs,
      ),
      decoration: BoxDecoration(
        color: background,
        borderRadius: LanghuanTheme.borderRadiusSm,
      ),
      child: Text(text, style: theme.labelMedium?.copyWith(color: foreground)),
    );
  }
}

// ---------------------------------------------------------------------------
// Error display
// ---------------------------------------------------------------------------

/// Error box shown when feed preview or install fails: the shared
/// title-plus-detail form on the dialog's compact error surface.
class FeedErrorContent extends StatelessWidget {
  const FeedErrorContent({
    super.key,
    required this.presentation,
    required this.colorScheme,
  });

  final ErrorPresentation presentation;
  final ColorScheme colorScheme;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final hasDetail = presentation.detail.isNotEmpty;

    return Container(
      width: 300,
      padding: const EdgeInsets.all(LanghuanTheme.spaceMd),
      decoration: BoxDecoration(
        color: colorScheme.errorContainer,
        borderRadius: LanghuanTheme.borderRadiusMd,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.error_outline, color: colorScheme.onErrorContainer),
          const SizedBox(width: LanghuanTheme.spaceSm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  presentation.title,
                  style: theme.textTheme.titleSmall?.copyWith(
                    color: colorScheme.onErrorContainer,
                  ),
                ),
                if (hasDetail) ...[
                  const SizedBox(height: LanghuanTheme.spaceXs),
                  Text(
                    presentation.detail,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: colorScheme.onErrorContainer,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
