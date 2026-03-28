# Trivandrum City Officials

An interactive web map of the 100 municipal wards in Trivandrum, Kerala.
The application renders ward boundaries and displays associated
demographic data and elected representative details from a local CSV
dataset.

## Features

-   Interactive Leaflet map with TopoJSON ward boundaries.
-   Resizable sidebar displaying councillor information and 2011 census
    demographics.
-   Point-in-polygon location lookup via map clicks.
-   Responsive layout utilizing a bottom-sheet drawer on mobile
    viewports.
-   Static frontend architecture with zero external API dependencies.

## Tech Stack

-   **Build Tool**: Vite
-   **Mapping**: Leaflet, TopoJSON
-   **Styling**: Vanilla CSS with custom properties
-   **Runtime**: Vanilla JavaScript (ES6+)

## Local Development

Requires Node.js (v18 or higher).

1.  Clone the repository:

    ``` bash
    git clone https://github.com/YOUR_USERNAME/YOUR_REPO.git
    cd YOUR_REPO
    ```

2.  Install dependencies:

    ``` bash
    npm install
    ```

3.  Start the development server:

    ``` bash
    npm run dev
    ```

To build for production, run:

``` bash
npm run build
```

The optimized output is generated in the `dist/` directory.

## Data Architecture

All geographic and tabular data is stored locally in `public/data/`.

-   `trivandrum_wards.topojson`: Contains the polygon geometries for the
    100 wards.
-   `tvm_district_boundary.topojson`: Contains the outer boundary
    geometry for the district.
-   `trivandrum_wards.csv`: Contains the tabular data (councillors,
    alliance, population) mapped to the geometries via the `ward_no`
    column.

To update representative or demographic information, edit the CSV file
directly. The application parses this file at runtime and joins it to
the TopoJSON features by matching the `Ward_No` property.

## Sources

-   **Ward Map Boundaries**:
    https://wardmap.ksmart.live/FinalN/FinalN_Thiruvanathapuram_Thiruvananthapuram.html
-   **Councillor Data**:
    https://keralapanchayathelection2025.online/corporation/thiruvananthapuram-municipal-corporation/
-   **District Boundary**:
    https://data.opencity.in/dataset/district-maps-for-states-of-india/resource/644d1c4c-a78f-41dd-ac83-97bd13beec4a

## Credits

-   Inspired by https://cityofficials.bengawalk.com
-   Map tiles provided by https://carto.com/ via
    https://www.openstreetmap.org contributors

## License

MIT
