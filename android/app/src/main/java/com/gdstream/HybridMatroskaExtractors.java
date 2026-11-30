package com.gdstream;

import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.ParserException;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;
import java.util.List;
import java.util.Map;

/** Keep container sniffing (including SAF URIs without extensions) and Matroska's own hvcC parser. */
final class HybridMatroskaExtractors implements ExtractorsFactory {
    private final DefaultExtractorsFactory defaults = new DefaultExtractorsFactory();
    private final boolean hdr10;
    private final Runnable onHybrid;

    HybridMatroskaExtractors(boolean hdr10, Runnable onHybrid) {
        this.hdr10 = hdr10;
        this.onHybrid = onHybrid;
    }

    static boolean hdr10BaseLayer(byte[] config, int transfer) {
        if (config == null || config.length < 4 || (config[2] & 255) >>> 1 != 8) return false;
        int compatibility = config.length > 4 ? (config[4] & 255) >>> 4 : 0;
        return compatibility == 1 || (compatibility == 0 && transfer == C.COLOR_TRANSFER_ST2084);
    }

    private Extractor[] replace(Extractor[] extractors) {
        for (int i = 0; i < extractors.length; i++) {
            if (extractors[i] instanceof MatroskaExtractor) {
                extractors[i] = new MatroskaExtractor(new DefaultSubtitleParserFactory(), 0) {
                    @Override protected void endMasterElement(int id) throws ParserException {
                        if (id == 0xAE) { // TrackEntry: hvcC, DV configuration and Colour have all arrived.
                            Track track = getCurrentTrack(id);
                            if ("V_MPEGH/ISO/HEVC".equals(track.codecId)
                                    && hdr10BaseLayer(track.dolbyVisionConfigBytes, track.colorTransfer)) {
                                onHybrid.run();
                                if (hdr10) {
                                    track.dolbyVisionConfigBytes = null;
                                    track.hasColorInfo = true;
                                    track.colorTransfer = C.COLOR_TRANSFER_ST2084;
                                    if (track.colorSpace == Format.NO_VALUE) track.colorSpace = C.COLOR_SPACE_BT2020;
                                }
                            }
                        }
                        super.endMasterElement(id);
                    }
                };
            }
        }
        return extractors;
    }

    @Override public Extractor[] createExtractors() { return replace(defaults.createExtractors()); }
    @Override public Extractor[] createExtractors(Uri uri, Map<String, List<String>> headers) {
        return replace(defaults.createExtractors(uri, headers));
    }
}
