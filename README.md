# Spotify Gabilan StreamDock

**Client extension for Spicetify that connects to the StreamDock Spotify Gabilan plugin.**

## Description

This extension allows Spotify to connect to the Gabilan plugin for StreamDock Mirabox, enabling remote control and advanced integration with the StreamDock device.

## Features

- WebSocket connection to the StreamDock plugin's Node.js server
- Real-time synchronization of Spotify playback status
- Support for playlist control
- Capture of track information, albums, and covers
- Integration with the Spotify API via Spicetify

## Installation

### Prerequisites

- [Spicetify](https://spicetify.app/) installed and configured
- Spotify Desktop Client

### Installation Steps

1. Clone this repository or download the `spotify_remote_extension.js` file
2. Copy the file to the Spicetify extensions directory:
   - **Windows**: `%USERPROFILE%\.spicetify\Extensions\`
   - **Linux/macOS**: `~/.config/spicetify/Extensions/`

3. Add the extension to the Spicetify configuration file:
   ```bash
   spicetify config extensions spotify_remote_extension.js
   ```

4. Apply the changes:
   ```bash
   spicetify apply
   ```

## Usage

After installation, the extension will load automatically when Spotify starts. It will attempt to connect to the StreamDock Gabilan plugin's WebSocket server.

### StreamDock Connection

The extension automatically connects to the local server on the default port. Ensure the StreamDock Gabilan plugin is running.

## Functionalities

- **Status Synchronization**: Sends information about the current track, playback status, progress, and volume
- **Playlist Control**: Lists and manages user playlists
- **Album Covers**: Extracts and sends album cover URLs
- **Remote Commands**: Receives commands from the StreamDock to control Spotify

## Compatibility

- Spotify Desktop Client (Windows, macOS, Linux)
- Spicetify v2.x or later
- StreamDock Mirabox with Gabilan plugin

## Technical Notes

This extension **does not** modify Spotify's CSS or appearance. It only adds communication functionalities with the StreamDock device.

## Support

For issues or questions, please open an issue in this repository.

## License

MIT License

---

**Developed for integration with StreamDock Mirabox**
