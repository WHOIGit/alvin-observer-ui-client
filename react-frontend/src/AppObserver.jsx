import React from "react";
import { Container, Box } from "@mui/material";
import makeStyles from '@mui/styles/makeStyles';

import HighlightErrorBoundary from "./components/HighlightErrorBoundary";
import ObserverUIContainer from "./features/observer-ui/ObserverUIContainer";
import { SEALOG_URL } from "./config";

import "@fontsource/roboto";
import "@fontsource/roboto/700.css";

const useStyles = makeStyles((theme) => ({
  sealogBox: {
    backgroundColor: "black",
    paddingTop: "40px",
  },
  sealogFrame: {
    width: "100%",
    height: "100%",
    position: "absolute",
    border: "none",
  },
  noSelect: {
    userSelect: "none",
  },
}));

export default function AppObserver() {
  const classes = useStyles();

  return (
    <Container maxWidth={false} disableGutters={true}>
      <Box className={classes.noSelect}>
        <HighlightErrorBoundary>
          <ObserverUIContainer />
        </HighlightErrorBoundary>
      </Box>
      <Box className={[classes.noSelect, classes.sealogBox]}>
        <iframe
          src={SEALOG_URL}
          className={`${classes.sealogFrame} highlight-block`}
          title="sealog"
        />
      </Box>
    </Container>
  );
}
